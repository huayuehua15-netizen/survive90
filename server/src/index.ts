import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import type { RankTab } from '../../assets/scripts/net/protocol';
import { LeaderboardStore, sanitizeName, validateSoloSummary } from './leaderboard';
import { Peer, type SocketLike } from './peer';
import { RoomManager } from './manager';

export interface ServerOptions {
  port?: number;
  host?: string;
  dataFile?: string | null;
  e2e?: boolean;
  quiet?: boolean;
}

export interface ServerHandle {
  port: number;
  httpServer: HttpServer;
  store: LeaderboardStore;
  rooms: RoomManager;
  close(): Promise<void>;
}

const MAX_BODY = 16 * 1024;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function wsAdapter(ws: WebSocket): SocketLike {
  return {
    get readyState() {
      return ws.readyState;
    },
    send(data: string | ArrayBuffer | Uint8Array, opts?: { binary?: boolean }) {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (opts?.binary) ws.send(data as ArrayBuffer, { binary: true });
      else ws.send(data as string);
    },
    close(code?: number, reason?: string) {
      ws.close(code, reason);
    },
  };
}

export async function startServer(opts: ServerOptions = {}): Promise<ServerHandle> {
  // 打包后 import.meta.url 为 server/dist/server.mjs，向上一级即 server/data
  const defaultDataFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'leaderboard.json');
  let filePath: string | null = opts.dataFile !== undefined ? opts.dataFile : defaultDataFile;
  if (process.env.SURVIVE90_DATA !== undefined) filePath = process.env.SURVIVE90_DATA || null;

  const store = new LeaderboardStore({ file: filePath });
  const rooms = new RoomManager({ store, e2e: opts.e2e ?? process.env.SURVIVE90_E2E === '1' });
  const peers = new Set<Peer>();
  const ipSubmitAt = new Map<string, number>();

  const httpServer = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const p = url.pathname;

      if (req.method === 'OPTIONS') {
        sendJson(res, 204, {});
        return;
      }

      if (req.method === 'GET' && p === '/api/health') {
        sendJson(res, 200, { ok: true, rooms: rooms.activeRooms, uptimeSec: Math.floor(process.uptime()), tickRate: 30 });
        return;
      }

      if (req.method === 'GET' && p === '/api/leaderboard') {
        const tabRaw = url.searchParams.get('tab') || 'all';
        const tab: RankTab = tabRaw === 'week' || tabRaw === 'coop' ? tabRaw : 'all';
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || 50) || 50));
        sendJson(res, 200, { ok: true, tab, entries: store.list(tab, limit) });
        return;
      }

      if (req.method === 'GET' && p.startsWith('/api/rooms/')) {
        const code = p.slice('/api/rooms/'.length).replace(/\D/g, '');
        const room = rooms.rooms.get(code);
        if (!room) {
          sendJson(res, 404, { ok: false, code: 'ROOM_NOT_FOUND', message: '房间不存在或已关闭' });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          code: room.code,
          phase: room.phase,
          humans: room.humanTokenCount,
          canJoin: room.hasOpenLobbySlot() || room.canJoinDropIn(),
        });
        return;
      }

      if (req.method === 'POST' && p === '/api/scores') {
        const raw = await readBody(req);
        let body: any;
        try {
          body = JSON.parse(raw);
        } catch {
          sendJson(res, 400, { ok: false, message: 'JSON 格式错误' });
          return;
        }
        const checked = validateSoloSummary(body?.summary ?? body);
        if (!checked.ok) {
          sendJson(res, 400, { ok: false, message: checked.reason });
          return;
        }
        const ip = req.socket.remoteAddress || 'unknown';
        const now = Date.now();
        const last = ipSubmitAt.get(ip) || 0;
        if (now - last < 2500 && !opts.e2e) {
          sendJson(res, 429, { ok: false, message: '提交太频繁，请稍后再试' });
          return;
        }
        ipSubmitAt.set(ip, now);
        const name = sanitizeName(body?.name, '幸存者');
        const { entry, rank } = store.add({
          name,
          score: checked.value.score,
          time: checked.value.time,
          level: checked.value.level,
          kills: checked.value.kills,
          victory: checked.value.victory,
          mode: 'solo',
          verified: false,
        });
        sendJson(res, 200, { ok: true, rank, id: entry.id });
        return;
      }

      sendJson(res, 404, { ok: false, message: 'not found' });
    } catch (err: any) {
      if (!res.writableEnded) sendJson(res, 400, { ok: false, message: err?.message || 'bad request' });
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const peer = new Peer(wsAdapter(ws), req.socket.remoteAddress || '');
    peers.add(peer);
    (ws as any).__peer = peer;

    ws.on('pong', () => {
      peer.isAlive = true;
    });
    ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      if (isBinary) return; // 客户端只发文本 JSON 指令
      const raw = Buffer.isBuffer(data) ? data.toString('utf8') : Array.isArray(data) ? Buffer.concat(data).toString('utf8') : String(data);
      rooms.handleText(peer, raw);
    });
    ws.on('close', () => {
      peers.delete(peer);
      rooms.onClose(peer);
    });
    ws.on('error', () => {
      // 由 close 事件统一清理
    });

    rooms.onConnect(peer);
  });

  // 心跳剔除死连接
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const peer = (ws as any).__peer as Peer | undefined;
      if (!peer) continue;
      if (!peer.isAlive) {
        ws.terminate();
        continue;
      }
      peer.isAlive = false;
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }
    // 顺带清理提交限流表
    const now = Date.now();
    for (const [ip, t] of ipSubmitAt) if (now - t > 60_000) ipSubmitAt.delete(ip);
  }, 15_000);
  heartbeat.unref();

  const host = opts.host ?? process.env.HOST ?? '0.0.0.0';
  const port = opts.port ?? Number(process.env.PORT || 8787);

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  const actualPort = (httpServer.address() as AddressInfo).port;
  if (!opts.quiet) {
    console.log(`[survive90] server listening on http://${host}:${actualPort} (ws path /ws, rooms=${rooms.activeRooms})`);
  }

  let closed = false;
  return {
    port: actualPort,
    httpServer,
    store,
    rooms,
    close: () => {
      if (closed) return Promise.resolve();
      closed = true;
      clearInterval(heartbeat);
      for (const peer of [...peers]) peer.close();
      peers.clear();
      rooms.close();
      store.close();
      for (const ws of wss.clients) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
      try {
        wss.close();
      } catch {
        // noServer 模式下可能尚未进入 running 状态
      }
      return new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        httpServer.close(done);
        const anyServer = httpServer as HttpServer & { closeAllConnections?: () => void };
        anyServer.closeAllConnections?.();
        // 兜底：即便连接没有及时清空，也不让测试/退出流程挂住
        setTimeout(done, 600);
      });
    },
  };
}

// 仅当真正作为 server.mjs 入口运行时才自动监听；被打包进测试文件时不启动
const isMain = !!process.argv[1] && /server\.mjs$/.test(process.argv[1].replace(/\\/g, '/')) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  startServer({
    port: Number(process.env.PORT || 8787),
    dataFile: process.env.SURVIVE90_DATA === ':memory:' ? null : undefined,
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
