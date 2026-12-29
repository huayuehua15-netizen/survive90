import { decodeSnapshot } from './protocol';
import type { ClientMsg, RoomInfo, ServerMsg } from './protocol';
import type { SimEvent } from '../core/sim';
import type { UpgradeOption } from '../core/upgrades';
import { SnapshotBuffer } from './interpolate';

export interface GameSocket {
  binaryType?: string;
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: any }) => void) | null;
  onclose: ((ev?: any) => void) | null;
  onerror: ((ev?: any) => void) | null;
  send(data: string | ArrayBuffer): void;
  close(): void;
}

export type NetConnectionState = 'offline' | 'connecting' | 'connected' | 'reconnecting';

export interface NetClientHooks {
  createSocket: (url: string) => GameSocket;
  getServer: () => { wsUrl: string; httpBase: string };
  getToken: () => string;
  setToken: (token: string) => void;
  getName: () => string;
  onStateChange?: (state: NetConnectionState) => void;
  onRoom?: (room: RoomInfo) => void;
  onStart?: (msg: Extract<ServerMsg, { t: 'start' }>) => void;
  onEvents?: (events: SimEvent[]) => void;
  onChoices?: (msg: Extract<ServerMsg, { t: 'choices' }>) => void;
  onPlay?: () => void;
  onOver?: (msg: Extract<ServerMsg, { t: 'over' }>) => void;
  onLeft?: () => void;
  onToast?: (text: string) => void;
  onError?: (code: string, message: string) => void;
  onSnapshot?: (serverNow: number) => void;
}

const BACKOFF_SEC = [0.6, 1.2, 2, 3, 4];

export class NetClient {
  readonly buffer = new SnapshotBuffer();
  readonly msgCounts: Record<string, number> = {};
  state: NetConnectionState = 'offline';
  room: RoomInfo | null = null;
  you = 0;
  rtt = 0;
  connected = false;

  private socket: GameSocket | null = null;
  private manualClose = false;
  private warmOnly = false;
  private pendingMsg: ClientMsg | null = null;
  private pingTimer = 0;
  private reconnectTimer = 0;
  private reconnectAttempts = 0;
  private reconnectElapsed = 0;
  private inputTimer = 0;
  private inputSeq = 1;
  private lastMx = 0;
  private lastMy = 0;
  private inputDirty = false;

  constructor(private hooks: NetClientHooks) {}

  get inRoom(): boolean {
    return this.room !== null;
  }

  private setState(s: NetConnectionState): void {
    if (this.state === s) return;
    this.state = s;
    this.hooks.onStateChange?.(s);
  }

  // 用户主动建房 / 加入 / 快速匹配：连接后发送（或在线直接发送）
  requestAction(msg: ClientMsg): void {
    this.manualClose = false;
    this.warmOnly = false;
    if (this.connected && this.socket && this.socket.readyState === 1) {
      this.sendJson(msg);
      return;
    }
    this.pendingMsg = msg;
    if (this.state !== 'connecting' && this.state !== 'reconnecting') this.setState('connecting');
    this.reconnectAttempts = 0;
    this.reconnectElapsed = 0;
    this.openSocket();
  }

  // 断线/刷新后重连：携带 token 让服务端把连接绑回原席位
  reconnectNow(): void {
    if (this.connected || this.state === 'connecting') return;
    this.manualClose = false;
    this.warmOnly = false;
    this.pendingMsg = null;
    this.reconnectTimer = 0;
    this.reconnectAttempts = 0;
    this.reconnectElapsed = 0;
    this.setState('connecting');
    this.openSocket();
  }

  // 启动时若 sessionStorage 里留有上一局 token，尝试自动恢复对局
  resumeSession(): boolean {
    if (!this.hooks.getToken()) return false;
    this.reconnectNow();
    return true;
  }

  // 刚打开联机面板时预连接服务器，减少点击创建后的等待
  warmConnect(): void {
    if (this.connected || this.state === 'connecting' || this.state === 'reconnecting') return;
    this.manualClose = false;
    this.pendingMsg = null;
    this.warmOnly = true;
    this.reconnectAttempts = 0;
    this.reconnectElapsed = 0;
    this.setState('connecting');
    this.openSocket();
  }

  update(dt: number): void {
    this.inputTimer += dt;

    if (this.connected) {
      this.pingTimer += dt;
      if (this.pingTimer >= 2.5) {
        this.pingTimer = 0;
        this.sendJson({ t: 'ping', ts: Date.now() });
      }
    }

    if (this.state === 'reconnecting') {
      this.reconnectElapsed += dt;
      this.reconnectTimer -= dt;
      if (this.reconnectTimer <= 0) {
        this.reconnectTimer = 5;
        this.openSocket();
      }
    }

    if (this.inputDirty && (this.inputTimer >= 0.05 || (this.lastMx === 0 && this.lastMy === 0))) {
      this.inputTimer = 0;
      this.inputDirty = false;
      this.sendJson({ t: 'input', seq: this.inputSeq++, mx: this.lastMx, my: this.lastMy });
    }
  }

  sendMove(mx: number, my: number): void {
    const cx = Number.isFinite(mx) ? Math.max(-1, Math.min(1, mx)) : 0;
    const cy = Number.isFinite(my) ? Math.max(-1, Math.min(1, my)) : 0;
    this.lastMx = cx;
    this.lastMy = cy;
    this.inputDirty = true;
  }

  choose(index: number): void {
    this.sendJson({ t: 'choose', index });
  }

  reroll(): void {
    this.sendJson({ t: 'reroll' });
  }

  setReady(ready: boolean): void {
    this.sendJson({ t: 'ready', ready });
  }

  // 退出当前房间但保持底层连接可用（回主菜单仍可快速开下一局）
  leaveRoom(): void {
    this.sendJson({ t: 'leave' });
    this.pendingMsg = null;
    this.room = null;
    this.buffer.reset();
    this.lastMx = 0;
    this.lastMy = 0;
    this.inputDirty = false;
  }

  sendDebug(msg: Extract<ClientMsg, { t: 'debug' }>): void {
    this.sendJson(msg);
  }

  disconnect(): void {
    this.manualClose = true;
    this.pendingMsg = null;
    this.room = null;
    this.buffer.reset();
    const sock = this.socket;
    this.socket = null;
    this.connected = false;
    if (sock) {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onclose = null;
      sock.onerror = null;
      try {
        sock.close();
      } catch {
        // ignore
      }
    }
    this.setState('offline');
  }

  private scheduleReconnect(): void {
    if (this.manualClose) return;
    if (!this.room && !this.pendingMsg) {
      this.setState('offline');
      return;
    }
    if (this.reconnectElapsed > 50) {
      this.setState('offline');
      this.room = null;
      this.buffer.reset();
      this.hooks.onToast?.('联机连接超时，请重新加入房间');
      this.hooks.onLeft?.();
      return;
    }
    const delay = BACKOFF_SEC[Math.min(this.reconnectAttempts, BACKOFF_SEC.length - 1)];
    this.reconnectAttempts++;
    this.reconnectTimer = delay;
    this.setState('reconnecting');
  }

  private openSocket(): void {
    const urls = this.hooks.getServer();
    if (!urls.wsUrl) {
      this.setState('offline');
      this.warmOnly = false;
      this.hooks.onToast?.('未配置联机服务器地址（请在 net/config.ts 设置 ONLINE_SERVER）');
      if (this.room || this.pendingMsg) this.hooks.onLeft?.();
      return;
    }

    const prev = this.socket;
    if (prev) {
      prev.onopen = null;
      prev.onmessage = null;
      prev.onclose = null;
      prev.onerror = null;
      try {
        prev.close();
      } catch {
        // ignore
      }
    }

    const sock = this.hooks.createSocket(urls.wsUrl);
    this.socket = sock;
    this.connected = false;
    try {
      sock.binaryType = 'arraybuffer';
    } catch {
      // 部分平台只读，忽略
    }

    sock.onopen = () => {
      if (this.socket !== sock) return;
      this.connected = true;
      this.reconnectAttempts = 0;
      this.reconnectElapsed = 0;
      this.setState('connected');
      const name = this.hooks.getName();
      const token = this.hooks.getToken();
      if (this.pendingMsg || this.warmOnly) {
        this.sendJson({ t: 'hello', name, token: token || undefined, forceNew: true });
        if (this.pendingMsg) {
          const m = this.pendingMsg;
          this.pendingMsg = null;
          this.sendJson(m);
        }
        this.warmOnly = false;
      } else {
        this.sendJson({ t: 'hello', name, token: token || undefined });
      }
      if (this.lastMx !== 0 || this.lastMy !== 0) {
        this.inputDirty = true;
        this.inputTimer = 1;
      }
    };

    sock.onmessage = (ev: { data: any }) => {
      if (this.socket !== sock) return;
      const data = ev.data;
      if (typeof data === 'string') {
        let msg: ServerMsg | null = null;
        try {
          msg = JSON.parse(data) as ServerMsg;
        } catch {
          msg = null;
        }
        if (msg) this.handleJson(msg);
        return;
      }
      let buf: ArrayBuffer | null = null;
      if (data instanceof ArrayBuffer) buf = data;
      else if (data && ArrayBuffer.isView(data)) {
        const view = data as ArrayBufferView;
        const copy = new ArrayBuffer(view.byteLength);
        new Uint8Array(copy).set(new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength));
        buf = copy;
      }
      if (!buf) return;
      try {
        const snap = decodeSnapshot(buf);
        this.buffer.push(snap);
        this.hooks.onSnapshot?.(snap.serverNow);
      } catch {
        // 忽略坏包，下一帧快照会自愈
      }
    };

    sock.onclose = () => {
      if (this.socket !== sock) return;
      this.socket = null;
      this.connected = false;
      this.pingTimer = 0;
      if (this.manualClose) {
        this.setState('offline');
        return;
      }
      this.scheduleReconnect();
    };

    sock.onerror = () => {
      // 连接失败统一交给 onclose 处理（浏览器与 tt 都会随后触发 close）
    };
  }

  private sendJson(msg: ClientMsg): void {
    if (!this.socket || !this.connected || this.socket.readyState !== 1) return;
    try {
      this.socket.send(JSON.stringify(msg));
    } catch {
      // 断开时由 close 流程处理
    }
  }

  private handleJson(msg: ServerMsg): void {
    this.msgCounts[msg.t] = (this.msgCounts[msg.t] ?? 0) + 1;
    switch (msg.t) {
      case 'welcome':
        this.hooks.setToken(msg.token);
        break;
      case 'room':
        this.room = msg.room;
        this.you = msg.room.you;
        this.hooks.onRoom?.(msg.room);
        break;
      case 'start':
        this.buffer.reset();
        this.buffer.onPong(Date.now(), msg.serverNow, Date.now());
        this.lastMx = 0;
        this.lastMy = 0;
        this.inputDirty = false;
        this.inputTimer = 0;
        this.pingTimer = 2.2;
        this.hooks.onStart?.(msg);
        break;
      case 'ev':
        this.hooks.onEvents?.(msg.events);
        break;
      case 'choices':
        this.hooks.onChoices?.(msg);
        break;
      case 'play':
        this.hooks.onPlay?.();
        break;
      case 'over':
        this.hooks.onOver?.(msg);
        break;
      case 'left':
        this.room = null;
        this.buffer.reset();
        this.hooks.onLeft?.();
        break;
      case 'pong':
        this.rtt = Math.max(0, Math.round(Date.now() - msg.ts));
        this.buffer.onPong(msg.ts, msg.now, Date.now());
        break;
      case 'error':
        if (msg.code === 'RESUME_NOT_FOUND') {
          this.manualClose = true;
          this.pendingMsg = null;
          this.room = null;
          this.buffer.reset();
          const s = this.socket;
          this.socket = null;
          this.connected = false;
          if (s) {
            try {
              s.close();
            } catch {
              // ignore
            }
          }
          this.setState('offline');
          this.hooks.onToast?.(msg.message);
          this.hooks.onLeft?.();
        } else {
          this.hooks.onToast?.(msg.message);
          this.hooks.onError?.(msg.code, msg.message);
        }
        break;
      default:
        break;
    }
  }
}
