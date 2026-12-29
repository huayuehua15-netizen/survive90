import { randomBytes } from 'node:crypto';
import type { ClientMsg } from '../../assets/scripts/net/protocol';
import { LeaderboardStore, sanitizeName } from './leaderboard';
import { Peer } from './peer';
import { Room } from './room';

export interface RoomManagerOptions {
  store: LeaderboardStore;
  e2e?: boolean;
}

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  private store: LeaderboardStore;
  private e2e: boolean;

  constructor(opts: RoomManagerOptions) {
    this.store = opts.store;
    this.e2e = !!opts.e2e;
  }

  get activeRooms(): number {
    return this.rooms.size;
  }

  onConnect(peer: Peer): void {
    // 等客户端 hello 或首个建房/加入请求时再回 welcome，保证包顺序确定
  }

  private ensureWelcome(peer: Peer): void {
    if (peer.welcomed) return;
    peer.welcomed = true;
    peer.sendJson({ t: 'welcome', token: peer.token });
  }

  onClose(peer: Peer): void {
    if (peer.room) peer.room.onSocketClosed(peer);
  }

  private allocCode(): string | null {
    for (let i = 0; i < 200; i++) {
      const code = String(1000 + Math.floor(Math.random() * 9000));
      if (!this.rooms.has(code)) return code;
    }
    return null;
  }

  private makeRoom(isPublic: boolean, endless = false, duel = false): Room | null {
    const code = this.allocCode();
    if (!code) return null;
    const room = new Room({
      code,
      isPublic,
      endless,
      duel,
      store: this.store,
      e2e: this.e2e,
      onDestroy: (r) => {
        if (this.rooms.get(r.code) === r) this.rooms.delete(r.code);
      },
    });
    this.rooms.set(code, room);
    return room;
  }

  handleText(peer: Peer, raw: string): void {
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    this.handleMsg(peer, msg as ClientMsg);
  }

  handleMsg(peer: Peer, msg: ClientMsg): void {
    switch (msg.t) {
      case 'hello': {
        if (msg.name) peer.name = sanitizeName(msg.name, peer.name);
        if (typeof msg.token === 'string' && msg.token.length >= 16 && msg.token.length <= 128) {
          for (const room of this.rooms.values()) {
            if (room.findSlotByToken(msg.token)) {
              peer.token = msg.token;
              room.reattach(peer);
              return;
            }
          }
          if (!msg.forceNew) {
            this.ensureWelcome(peer);
            peer.sendJson({ t: 'error', code: 'RESUME_NOT_FOUND', message: '原房间已关闭或重连超时，请重新开始' });
            return;
          }
        }
        this.ensureWelcome(peer);
        return;
      }
      case 'create': {
        this.ensureWelcome(peer);
        if (msg.name) peer.name = sanitizeName(msg.name, peer.name);
        if (peer.room) peer.room.leave(peer, true);
        const room = this.makeRoom(false, msg.endless === true, msg.duel === true);
        if (!room) {
          peer.sendJson({ t: 'error', code: 'SERVER_BUSY', message: '房间数量已达上限，请稍后再试' });
          return;
        }
        room.join(peer, msg.name ?? peer.name);
        return;
      }
      case 'join': {
        this.ensureWelcome(peer);
        const code = String(msg.code ?? '').replace(/\D/g, '');
        if (code.length !== 4) {
          peer.sendJson({ t: 'error', code: 'BAD_CODE', message: '请输入 4 位数字房间码' });
          return;
        }
        const room = this.rooms.get(code);
        if (!room) {
          peer.sendJson({ t: 'error', code: 'ROOM_NOT_FOUND', message: '房间不存在或已关闭，请核对房间码' });
          return;
        }
        const res = room.join(peer, msg.name ?? peer.name);
        if (!res.ok) peer.sendJson({ t: 'error', code: 'JOIN_FAILED', message: res.message || '无法加入该房间' });
        return;
      }
      case 'quick': {
        this.ensureWelcome(peer);
        if (msg.name) peer.name = sanitizeName(msg.name, peer.name);
        if (peer.room) peer.room.leave(peer, true);
        const wantDuel = msg.duel === true;
        let room: Room | undefined;
        for (const r of this.rooms.values()) {
          if (r.isPublic && !r.endless && r.duel === wantDuel && r.phase === 'lobby' && r.hasOpenLobbySlot()) {
            room = r;
            break;
          }
        }
        if (!room) room = this.makeRoom(true, false, wantDuel) || undefined;
        if (!room) {
          peer.sendJson({ t: 'error', code: 'SERVER_BUSY', message: '服务器繁忙，请稍后再试' });
          return;
        }
        room.join(peer, msg.name ?? peer.name);
        return;
      }
      case 'ping':
        peer.sendJson({ t: 'pong', ts: Number(msg.ts) || 0, now: Date.now() });
        return;
      case 'leave':
        if (peer.room) peer.room.leave(peer, false);
        else peer.sendJson({ t: 'left' });
        return;
      case 'ready':
      case 'input':
      case 'choose':
      case 'reroll':
      case 'debug':
        if (peer.room) peer.room.handleMessage(peer, msg);
        return;
      default:
        return;
    }
  }

  close(): void {
    for (const room of [...this.rooms.values()]) room.destroy();
    this.rooms.clear();
  }

  tokenForNewRoomSalt(): string {
    return randomBytes(4).toString('hex');
  }
}
