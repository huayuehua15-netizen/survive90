import { randomBytes } from 'node:crypto';
import type { ServerMsg } from '../../assets/scripts/net/protocol';
import { defaultPlayerName } from './leaderboard';
import type { Room } from './room';

export interface SocketLike {
  readyState: number;
  send(data: string | ArrayBuffer | Uint8Array, opts?: { binary?: boolean }): void;
  close(code?: number, reason?: string): void;
}

export class Peer {
  readonly id: string;
  token: string;
  name: string;
  room: Room | null = null;
  slot = -1;
  isAlive = true;
  welcomed = false;
  remoteIp = '';

  inputWindowAt = Date.now();
  inputCount = 0;
  lastSoloSubmitAt = 0;

  constructor(private socket: SocketLike, remoteIp = '') {
    this.id = randomBytes(8).toString('hex');
    this.token = randomBytes(16).toString('hex');
    this.name = defaultPlayerName();
    this.remoteIp = remoteIp;
  }

  get open(): boolean {
    return this.socket.readyState === 1;
  }

  sendJson(msg: ServerMsg | Record<string, unknown>): void {
    if (!this.open) return;
    try {
      this.socket.send(JSON.stringify(msg));
    } catch {
      // 连接已断开时忽略，close 事件会清理席位
    }
  }

  sendBinary(data: ArrayBuffer): void {
    if (!this.open) return;
    try {
      this.socket.send(data, { binary: true });
    } catch {
      // 同上
    }
  }

  close(): void {
    try {
      this.socket.close();
    } catch {
      // ignore
    }
  }

  allowInput(): boolean {
    const now = Date.now();
    if (now - this.inputWindowAt >= 1000) {
      this.inputWindowAt = now;
      this.inputCount = 0;
    }
    this.inputCount++;
    return this.inputCount <= 90;
  }
}
