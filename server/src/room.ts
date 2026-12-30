import { Sim, COOP, DUEL, computeSteer, pickAutopilotChoice } from '../../assets/scripts/core/index';
import type { SimEvent, RunSummary } from '../../assets/scripts/core/sim';
import {
  SERVER_TICK_RATE, SNAPSHOT_EVERY_TICKS,
  buildSnapshot, encodeSnapshot,
} from '../../assets/scripts/net/protocol';
import type {
  ClientMsg, PlayerOverStat, RoomInfo, RoomPhase, ServerMsg,
} from '../../assets/scripts/net/protocol';
import { LeaderboardStore, sanitizeName } from './leaderboard';
import type { Peer } from './peer';

export const RECONNECT_GRACE_MS = 60_000;
export const CHOICE_TIMEOUT_MS = 45_000;
const DT = 1 / SERVER_TICK_RATE;

interface SlotState {
  slot: number;
  token: string | null;
  peer: Peer | null;
  name: string;
  ready: boolean;
  bot: boolean;          // 纯电脑席位（可被加入者替换）
  aiDriving: boolean;    // 本局当前由 AI 驾驶（断线/电脑位）
  inputX: number;
  inputY: number;
  disconnectAt: number;
}

export interface RoomOptions {
  code: string;
  isPublic: boolean;
  endless?: boolean;
  duel?: boolean;
  store: LeaderboardStore;
  e2e?: boolean;
  onDestroy?: (room: Room) => void;
  now?: () => number;
}

export class Room {
  readonly code: string;
  readonly isPublic: boolean;
  readonly endless: boolean;
  readonly duel: boolean;
  phase: RoomPhase = 'lobby';
  slots: SlotState[];
  sim: Sim;

  private store: LeaderboardStore;
  private e2e: boolean;
  private onDestroyCb?: (room: Room) => void;
  private nowFn: () => number;

  private seed = 1;
  private matchSeq = 0;
  private tickCount = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private janitor: ReturnType<typeof setInterval> | null = null;
  private acc = 0;
  private lastPerf = 0;
  private eventQueue: SimEvent[] = [];
  private inLevelup = false;
  private levelupSince = 0;
  private overSent = false;
  private lastOverPayload: Extract<ServerMsg, { t: 'over' }> | null = null;
  private destroyed = false;
  private createdAt: number;

  constructor(opts: RoomOptions) {
    this.code = opts.code;
    this.isPublic = opts.isPublic;
    this.endless = !!opts.endless;
    this.duel = !!opts.duel;
    this.store = opts.store;
    this.e2e = !!opts.e2e;
    this.onDestroyCb = opts.onDestroy;
    this.nowFn = opts.now ?? (() => Date.now());
    this.createdAt = this.nowFn();
    this.seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    this.sim = new Sim({
      width: this.duel ? DUEL.W : COOP.ARENA_W,
      height: this.duel ? DUEL.H : COOP.ARENA_H,
      players: 2,
      seed: this.seed,
      mode: this.duel ? 'duel' : this.endless ? 'endless' : 'coop',
    });
    this.slots = [this.emptySlot(0), this.emptySlot(1)];
    this.janitor = setInterval(() => this.checkExpirations(), 2000);
    this.janitor.unref?.();
  }

  private emptySlot(slot: number): SlotState {
    return {
      slot,
      token: null,
      peer: null,
      name: '',
      ready: false,
      bot: false,
      aiDriving: false,
      inputX: 0,
      inputY: 0,
      disconnectAt: 0,
    };
  }

  get humanTokenCount(): number {
    let n = 0;
    for (const s of this.slots) if (s.token !== null && !s.bot) n++;
    return n;
  }

  get humanOnlineCount(): number {
    let n = 0;
    for (const s of this.slots) if (s.token !== null && !s.bot && s.peer && s.peer.open) n++;
    return n;
  }

  hasOpenLobbySlot(): boolean {
    if (this.phase !== 'lobby') return false;
    return this.slots.some(s => s.token === null && !s.bot);
  }

  canJoinDropIn(): boolean {
    if (this.phase !== 'playing' || this.sim.phase === 'over') return false;
    return this.slots.some(s => s.bot && !this.sim.players[s.slot].eliminated);
  }

  findSlotByToken(token: string): SlotState | null {
    for (const s of this.slots) {
      if (s.token && s.token === token && !s.bot) return s;
    }
    return null;
  }

  private slotInfo(s: SlotState): RoomInfo['players'][number] {
    if (s.token === null && !s.bot) return null;
    return {
      slot: s.slot,
      name: s.name,
      ready: s.ready,
      connected: !!(s.peer && s.peer.open),
      ai: s.aiDriving || s.bot,
      bot: s.bot,
    };
  }

  roomInfoFor(slot: number): RoomInfo {
    return {
      code: this.code,
      phase: this.phase,
      isPublic: this.isPublic,
      endless: this.endless,
      duel: this.duel,
      you: slot,
      players: [this.slotInfo(this.slots[0]), this.slotInfo(this.slots[1])],
    };
  }

  syncRoomToAll(): void {
    for (const s of this.slots) {
      if (s.peer && s.peer.open) s.peer.sendJson({ t: 'room', room: this.roomInfoFor(s.slot) });
    }
  }

  private sendRoomTo(peer: Peer): void {
    const slot = peer.room === this ? peer.slot : -1;
    peer.sendJson({ t: 'room', room: this.roomInfoFor(slot) });
  }

  // 加入大厅席位或中途接管未被淘汰的电脑位
  join(peer: Peer, rawName?: unknown): { ok: boolean; message?: string } {
    if (this.destroyed) return { ok: false, message: '房间已关闭' };
    if (peer.room === this && peer.slot >= 0) {
      this.sendRoomTo(peer);
      if (this.phase !== 'lobby') this.sendMatchStateTo(peer);
      return { ok: true };
    }

    if (rawName) peer.name = sanitizeName(rawName, peer.name);

    // 优先空的人类位
    let target = this.slots.find(s => s.token === null && !s.bot && this.phase === 'lobby') || null;
    // 中途加入/补位：接管非淘汰的电脑位
    if (!target && this.phase === 'playing') {
      target = this.slots.find(s => s.bot && !this.sim.players[s.slot].eliminated) || null;
    }
    if (!target) {
      if (this.phase === 'lobby') return { ok: false, message: '房间已满（2/2），请自己开一间' };
      return { ok: false, message: '对局已开始且没有可加入的位置' };
    }

    if (peer.room && peer.room !== this) peer.room.leave(peer, true);

    target.token = peer.token;
    target.peer = peer;
    target.name = sanitizeName(rawName ?? peer.name, '幸存者');
    target.ready = this.isPublic;
    target.bot = false;
    target.aiDriving = false;
    target.inputX = 0;
    target.inputY = 0;
    target.disconnectAt = 0;

    peer.room = this;
    peer.slot = target.slot;
    peer.name = target.name;

    this.syncRoomToAll();

    if (this.phase === 'playing') {
      this.sendMatchStateTo(peer);
      this.alertAll('有新搭档加入了战局');
    } else if (this.phase === 'over' && this.lastOverPayload) {
      peer.sendJson(this.lastOverPayload);
    }

    this.maybeStartPublic();
    return { ok: true };
  }

  // token 断线重连（或刷新页面恢复席位）
  reattach(peer: Peer): boolean {
    const s = this.findSlotByToken(peer.token);
    if (!s || this.destroyed) return false;

    if (s.peer && s.peer !== peer) {
      const old = s.peer;
      old.room = null;
      old.slot = -1;
      if (old.open) old.close();
    }
    s.peer = peer;
    s.disconnectAt = 0;
    s.aiDriving = s.bot ? true : false;
    s.inputX = 0;
    s.inputY = 0;
    peer.room = this;
    peer.slot = s.slot;
    peer.name = s.name;

    peer.sendJson({ t: 'welcome', token: peer.token });
    peer.welcomed = true;
    this.syncRoomToAll();
    if (this.phase !== 'lobby') this.sendMatchStateTo(peer);
    this.maybeStartPublic();
    return true;
  }

  private sendMatchStateTo(peer: Peer): void {
    peer.sendJson({
      t: 'start',
      seed: this.seed,
      matchId: this.code + '-' + this.matchSeq,
      tickRate: SERVER_TICK_RATE,
      arenaW: this.duel ? DUEL.W : COOP.ARENA_W,
      arenaH: this.duel ? DUEL.H : COOP.ARENA_H,
      names: [this.slots[0].name || '玩家1', this.slots[1].name || '玩家2'],
      serverNow: this.nowFn(),
      duel: this.duel,
    });
    if (this.sim.phase === 'levelup') this.sendChoicesTo(peer);
    else if (this.phase === 'over' && this.lastOverPayload) peer.sendJson(this.lastOverPayload);
    this.sendSnapshotTo(peer);
  }

  leave(peer: Peer, silent = false): void {
    if (peer.room !== this) return;
    const slotIdx = peer.slot;
    peer.room = null;
    peer.slot = -1;

    if (slotIdx < 0 || !this.slots[slotIdx]) return;
    const s = this.slots[slotIdx];
    if (s.peer === peer) {
      s.peer = null;
      s.inputX = 0;
      s.inputY = 0;
    }

    if (this.phase === 'playing' && this.sim.phase !== 'over') {
      // 对局中主动退出：角色转为电脑搭档继续陪队友打，不拖累剩余玩家
      s.token = null;
      s.bot = true;
      s.aiDriving = true;
      s.name = '电脑搭档';
      s.ready = true;
    } else {
      this.slots[slotIdx] = this.emptySlot(slotIdx);
    }

    if (!silent) peer.sendJson({ t: 'left' });
    this.broadcastRoomSafe();

    if (this.humanTokenCount === 0 && this.phase !== 'playing') {
      this.destroy();
    } else if (this.humanTokenCount === 0 && this.humanOnlineCount === 0 && this.phase === 'playing' && this.slots.every(x => x.bot || x.token === null)) {
      // 所有人都主动退出且没有保留席位 -> 直接结束释放
      this.destroy();
    } else if (!this.destroyed) {
      // 结算页：队友离开后，已点“再来一局”的玩家直接带电脑搭档开新局
      this.tryStartRematch();
    }
  }

  private broadcastRoomSafe(): void {
    if (!this.destroyed) this.syncRoomToAll();
  }

  onSocketClosed(peer: Peer): void {
    if (peer.room !== this) return;
    const s = this.slots[peer.slot];
    if (!s || s.peer !== peer) return;
    s.peer = null;
    s.inputX = 0;
    s.inputY = 0;
    s.disconnectAt = this.nowFn();
    peer.room = null;
    peer.slot = -1;

    if (this.phase !== 'lobby') s.aiDriving = true;
    this.syncRoomToAll();

    if (this.humanOnlineCount === 0 && this.humanTokenCount === 0) {
      this.destroy();
    }
  }

  handleMessage(peer: Peer, msg: ClientMsg): void {
    const s = peer.slot >= 0 ? this.slots[peer.slot] : null;
    switch (msg.t) {
      case 'ready': {
        if (!s || s.peer !== peer || s.bot) return;
        if (this.phase === 'lobby') {
          s.ready = !!msg.ready;
          this.syncRoomToAll();
          this.tryStartFromReady();
        } else if (this.phase === 'over') {
          s.ready = !!msg.ready;
          this.syncRoomToAll();
          this.tryStartRematch();
        }
        break;
      }
      case 'input': {
        if (!s || s.peer !== peer || this.phase !== 'playing' || this.sim.phase !== 'playing') return;
        if (!peer.allowInput()) return;
        const mx = Number(msg.mx);
        const my = Number(msg.my);
        if (!Number.isFinite(mx) || !Number.isFinite(my)) return;
        s.inputX = Math.max(-1, Math.min(1, mx));
        s.inputY = Math.max(-1, Math.min(1, my));
        break;
      }
      case 'choose': {
        if (!s || s.peer !== peer || this.sim.phase !== 'levelup') return;
        const idx = Math.floor(Number(msg.index));
        if (!Number.isFinite(idx)) return;
        if (this.sim.choose(idx, s.slot)) {
          this.levelupSince = this.nowFn();
          this.afterChoiceChange();
        }
        break;
      }
      case 'reroll': {
        if (!s || s.peer !== peer || this.sim.phase !== 'levelup') return;
        if (this.sim.reroll(s.slot)) {
          this.levelupSince = this.nowFn();
          this.afterChoiceChange();
        }
        break;
      }
      case 'debug': {
        if (!this.e2e) return;
        this.handleDebug(msg);
        break;
      }
      default:
        break;
    }
  }

  private handleDebug(msg: Extract<ClientMsg, { t: 'debug' }>): void {
    if (this.phase !== 'playing' || this.sim.phase === 'over') return;
    const slot = msg.slot === 1 ? 1 : 0;
    const val = Number(msg.value ?? 0);
    if (msg.op === 'xp') {
      this.sim.addXp(Math.max(1, Math.min(500, val || 50)), slot);
      if (this.sim.phase === 'levelup') {
        this.inLevelup = true;
        this.levelupSince = this.nowFn();
        this.syncChoicesToAll();
      }
    } else if (msg.op === 'hurt') {
      this.sim.players[slot].invuln = 0;
      this.sim.players[slot].passives.phase = 0;
      this.sim.hurt(Math.max(1, val || 9999), slot);
    } else if (msg.op === 'time') {
      this.sim.t = Math.max(0, Math.min(this.sim.duration - 0.05, val));
    } else if (msg.op === 'heal') {
      const p = this.sim.players[slot];
      p.hp = p.maxHp;
    } else if (msg.op === 'clearEnemies') {
      this.sim.enemies = [];
      this.sim.ebullets = [];
    } else if (msg.op === 'spawnNear') {
      const p = this.sim.players[slot];
      this.sim.spawnEnemy('mite', p.x + 40, p.y);
    }
    this.drainSimEvents();
    const simPhase: string = this.sim.phase;
    if (simPhase === 'over') this.handleOver();
    else this.sendSnapshotNow();
  }

  private alertAll(text: string): void {
    for (const s of this.slots) if (s.peer && s.peer.open) s.peer.sendJson({ t: 'ev', events: [{ type: 'alert', text }] });
  }

  private maybeStartPublic(): void {
    if (!this.isPublic || this.phase !== 'lobby') return;
    if (this.humanOnlineCount >= 2) {
      for (const s of this.slots) s.ready = true;
      this.syncRoomToAll();
      this.startMatch();
    }
  }

  private tryStartFromReady(): void {
    if (this.phase !== 'lobby') return;
    if (this.humanTokenCount < 2 || this.humanOnlineCount < 2) return;
    const humans = this.slots.filter(s => s.token !== null && !s.bot);
    if (humans.every(s => s.ready)) this.startMatch();
  }

  private tryStartRematch(): void {
    if (this.phase !== 'over') return;
    const connectedHumans = this.slots.filter(s => !s.bot && s.peer && s.peer.open);
    if (connectedHumans.length === 0) return;
    if (connectedHumans.every(s => s.ready)) this.startMatch();
  }

  startMatch(): void {
    this.clearLoopTimer();
    // 空缺席位补为电脑搭档；离线保留的席位也允许用电脑代打
    for (const s of this.slots) {
      if (!s.token || !s.peer || !s.peer.open) {
        if (s.token && !s.peer) {
          // 断线未超时：保留 token 供重连，同时 AI 代打
          s.bot = false;
          s.aiDriving = true;
        } else if (s.token === null) {
          s.bot = true;
          s.aiDriving = true;
          s.name = '电脑搭档';
          s.ready = true;
        }
      } else {
        s.bot = false;
        s.aiDriving = false;
      }
      s.inputX = 0;
      s.inputY = 0;
    }

    this.seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    this.sim = new Sim({
      width: this.duel ? DUEL.W : COOP.ARENA_W,
      height: this.duel ? DUEL.H : COOP.ARENA_H,
      players: 2,
      seed: this.seed,
      mode: this.duel ? 'duel' : this.endless ? 'endless' : 'coop',
    });
    this.sim.start(this.seed, 2);
    this.phase = 'playing';
    this.matchSeq++;
    this.tickCount = 0;
    this.acc = 0;
    this.lastPerf = performance.now();
    this.eventQueue = [];
    this.inLevelup = false;
    this.overSent = false;
    this.lastOverPayload = null;

    this.syncRoomToAll();
    for (const s of this.slots) {
      if (s.peer && s.peer.open) {
        s.peer.sendJson({
          t: 'start',
          seed: this.seed,
          matchId: this.code + '-' + this.matchSeq,
          tickRate: SERVER_TICK_RATE,
          arenaW: this.duel ? DUEL.W : COOP.ARENA_W,
          arenaH: this.duel ? DUEL.H : COOP.ARENA_H,
          names: [this.slots[0].name || '电脑搭档', this.slots[1].name || '电脑搭档'],
          serverNow: this.nowFn(),
          endless: this.endless,
          duel: this.duel,
        });
        this.sendSnapshotTo(s.peer);
      }
    }

    this.timer = setInterval(() => this.pump(), 1000 / SERVER_TICK_RATE);
    this.timer.unref?.();
  }

  private clearLoopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private pump(): void {
    if (this.destroyed || this.phase !== 'playing') return;
    const nowPerf = performance.now();
    this.acc += Math.min(0.2, Math.max(0, (nowPerf - this.lastPerf) / 1000));
    this.lastPerf = nowPerf;

    let steps = 0;
    while (this.acc >= DT && steps < 6 && this.phase === 'playing') {
      this.tickOnce(DT);
      this.acc -= DT;
      steps++;
    }
    if (this.acc > DT) this.acc = 0;
  }

  private tickOnce(dt: number): void {
    this.tickCount++;

    if (this.sim.phase === 'playing') {
      for (let i = 0; i < 2; i++) {
        const s = this.slots[i];
        if (s.aiDriving || s.bot || !s.peer) {
          const v = computeSteer(this.sim, i);
          this.sim.setMove(v.mx, v.my, i);
        } else {
          this.sim.setMove(s.inputX, s.inputY, i);
        }
      }
      this.sim.step(dt);
      this.drainSimEvents();
    }

    if (this.sim.phase === 'levelup') {
      if (!this.inLevelup) {
        this.inLevelup = true;
        this.levelupSince = this.nowFn();
        this.syncChoicesToAll();
      }
      let autoPicked = false;
      for (const s of this.slots) {
        if (this.sim.pendingFor(s.slot) <= 0) continue;
        const needAuto = s.aiDriving || s.bot || !s.peer || (this.nowFn() - this.levelupSince > CHOICE_TIMEOUT_MS);
        if (!needAuto) continue;
        // 托管/断线/超时：先按托管优先级选，选不中再由 autoPick 顺位兜底，保证一定选得掉
        const opts = this.sim.choicesFor(s.slot);
        const want = pickAutopilotChoice(opts);
        if (want < opts.length && this.sim.choose(want, s.slot)) autoPicked = true;
        else if (this.sim.autoPick(s.slot)) autoPicked = true;
      }
      if (autoPicked) this.afterChoiceChange();
    } else if (this.inLevelup) {
      this.inLevelup = false;
      this.afterChoiceChange();
    }

    const simPhaseNow = this.sim.phase as string;
    if (simPhaseNow === 'over' && !this.overSent) {
      this.drainSimEvents();
      this.handleOver();
      return;
    }

    if (this.tickCount % SNAPSHOT_EVERY_TICKS === 0) {
      this.broadcastSnapshots();
    }
  }

  private drainSimEvents(): void {
    const evs = this.sim.drainEvents();
    for (const ev of evs) {
      if (ev.type === 'hit') continue; // 伤害数字事件量大且不画，过滤以省流量
      this.eventQueue.push(ev);
    }
  }

  private flushEvents(): void {
    if (!this.eventQueue.length) return;
    const events = this.eventQueue;
    this.eventQueue = [];
    for (const s of this.slots) {
      if (s.peer && s.peer.open) s.peer.sendJson({ t: 'ev', events });
    }
  }

  private broadcastSnapshots(): void {
    this.flushEvents();
    for (const s of this.slots) {
      if (s.peer && s.peer.open) this.sendSnapshotTo(s.peer);
    }
  }

  private sendSnapshotNow(): void {
    this.broadcastSnapshots();
  }

  private sendSnapshotTo(peer: Peer): void {
    const data = buildSnapshot(
      this.sim,
      this.tickCount,
      this.nowFn(),
      [this.slots[0].aiDriving || this.slots[0].bot, this.slots[1].aiDriving || this.slots[1].bot],
    );
    peer.sendBinary(encodeSnapshot(data));
  }

  private afterChoiceChange(): void {
    this.drainSimEvents();
    this.flushEvents();
    this.syncChoicesToAll();
    if (this.sim.phase === 'playing' && this.inLevelup) {
      this.inLevelup = false;
      for (const s of this.slots) if (s.peer && s.peer.open) s.peer.sendJson({ t: 'play' });
      this.sendSnapshotNow();
    }
  }

  private syncChoicesToAll(): void {
    for (const s of this.slots) {
      if (s.peer && s.peer.open) this.sendChoicesTo(s.peer);
    }
  }

  private sendChoicesTo(peer: Peer): void {
    const slot = peer.slot;
    if (slot < 0 || !this.slots[slot]) return;
    const other = this.slots[slot === 0 ? 1 : 0];
    const pending = this.sim.pendingFor(slot);
    const inLevelup = this.sim.phase === 'levelup';
    peer.sendJson({
      t: 'choices',
      level: this.sim.players[slot].level,
      choices: inLevelup && pending > 0 ? this.sim.choicesFor(slot) : [],
      pending: inLevelup ? pending : 0,
      rerolls: this.sim.rerollsFor(slot),
      waiting: inLevelup && pending <= 0,
      mateDone: this.sim.pendingFor(other.slot) <= 0,
    });
  }

  private handleOver(): void {
    this.overSent = true;
    this.phase = 'over';
    this.clearLoopTimer();

    const summary: RunSummary = this.sim.summary;
    const players: PlayerOverStat[] = this.slots.map((s) => {
      const p = this.sim.players[s.slot];
      return {
        slot: s.slot,
        name: s.name || (s.bot ? '电脑搭档' : '队友'),
        kills: p.kills,
        damage: Math.round(p.damageDealt),
        hp: Math.max(0, Math.round(p.hp)),
        level: p.level,
        victory: this.duel ? this.sim.duelWinner === s.slot : summary.victory,
      };
    });

    const humanNames = this.slots.filter(s => !s.bot).map(s => s.name).filter(Boolean);
    const teamName = humanNames.length >= 2 ? humanNames.join(' & ') : (humanNames[0] || '合作双人');
    let rank = 0;
    if (summary.time >= 3 && !this.endless && !this.duel) {
      rank = this.store.add({
        name: teamName,
        score: summary.score,
        time: summary.time,
        level: summary.level,
        kills: summary.kills,
        victory: summary.victory,
        mode: 'coop',
        verified: true,
        partners: this.slots.map(s => s.name).filter(Boolean),
      }).rank;
    }

    // 已掉线且未回来的席位在结算后不再锁房，可被好友加入替换
    for (const s of this.slots) {
      s.ready = false;
      if (!s.peer || !s.peer.open) {
        if (s.token && s.disconnectAt && this.nowFn() - s.disconnectAt > RECONNECT_GRACE_MS) {
          this.resetToBot(s);
        }
      }
    }

    const payload: Extract<ServerMsg, { t: 'over' }> = {
      t: 'over',
      summary,
      players,
      rank,
      mode: this.duel ? 'duel' : summary.mode === 'endless' ? 'endless' : 'coop',
      // 决斗比分以结算包为准：客户端此时可能还没套用最后一帧快照
      ...(this.duel ? { duelScore: [this.sim.score[0], this.sim.score[1]] as [number, number] } : {}),
    };
    this.lastOverPayload = payload;
    // 先把终局快照发出去，再发结算包，客户端回放状态与结算面板保持一致
    this.broadcastSnapshots();
    for (const s of this.slots) {
      if (s.peer && s.peer.open) s.peer.sendJson(payload);
    }
    this.broadcastRoomSafe();
  }

  private resetToBot(s: SlotState): void {
    s.token = null;
    s.bot = true;
    s.aiDriving = true;
    s.name = '电脑搭档';
    s.ready = true;
    s.inputX = 0;
    s.inputY = 0;
    s.disconnectAt = 0;
  }

  private checkExpirations(): void {
    if (this.destroyed) return;
    const now = this.nowFn();
    let changed = false;
    for (const s of this.slots) {
      if (s.token && !s.bot && (!s.peer || !s.peer.open)) {
        if (!s.disconnectAt) s.disconnectAt = now;
        if (now - s.disconnectAt > RECONNECT_GRACE_MS) {
          if (this.phase === 'playing') this.resetToBot(s);
          else this.slots[s.slot] = this.emptySlot(s.slot);
          changed = true;
        }
      }
    }
    if (this.humanTokenCount === 0 && this.phase !== 'playing') {
      this.destroy();
      return;
    }
    if (this.humanTokenCount === 0 && this.phase === 'playing' && this.humanOnlineCount === 0) {
      // 没有任何在线人类且重连保留期已过 -> 回收
      this.destroy();
      return;
    }
    if (this.phase === 'lobby' && now - this.createdAt > 60 * 60 * 1000 && this.humanOnlineCount === 0) {
      this.destroy();
      return;
    }
    if (changed) {
      this.syncRoomToAll();
      // 结算页队友断线超过保留期：席位已清空，已点「再来一局」的玩家直接带电脑搭档开新局
      if (this.phase === 'over') this.tryStartRematch();
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearLoopTimer();
    if (this.janitor) {
      clearInterval(this.janitor);
      this.janitor = null;
    }
    for (const s of this.slots) {
      if (s.peer) {
        if (s.peer.room === this) {
          s.peer.room = null;
          s.peer.slot = -1;
        }
      }
    }
    this.onDestroyCb?.(this);
  }
}
