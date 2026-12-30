import { PASSIVE_ORDER, WEAPON_ORDER } from '../core/config';
import type { EnemyKind, GemKind, PassiveId, WeaponId } from '../core/config';
import type { RunSummary, Sim, SimEvent } from '../core/sim';
import type { UpgradeOption } from '../core/upgrades';

export const PROTOCOL_VERSION = 3;
export const SERVER_TICK_RATE = 30;
export const SNAPSHOT_HZ = 15;
export const SNAPSHOT_EVERY_TICKS = SERVER_TICK_RATE / SNAPSHOT_HZ;
export const INTERP_DELAY_MS = 100;

export const ENEMY_KINDS: EnemyKind[] = ['mite', 'shard', 'shell', 'spitter', 'splitter', 'elite', 'charger', 'bomber', 'duelist'];
export const GEM_KINDS: GemKind[] = ['gem', 'big', 'heal'];

export type RoomPhase = 'lobby' | 'playing' | 'over';
export type RankTab = 'all' | 'week' | 'coop';

export interface PlayerRoomInfo {
  slot: number;
  name: string;
  ready: boolean;
  connected: boolean;
  ai: boolean;
  bot: boolean;
}

export interface RoomInfo {
  code: string;
  phase: RoomPhase;
  isPublic: boolean;
  endless: boolean;
  duel?: boolean;
  you: number;
  players: (PlayerRoomInfo | null)[];
}

export interface PlayerOverStat {
  slot: number;
  name: string;
  kills: number;
  damage: number;
  hp: number;
  level: number;
  victory: boolean;
}

export type ClientMsg =
  | { t: 'hello'; token?: string; name?: string; forceNew?: boolean }
  | { t: 'create'; name?: string; endless?: boolean; duel?: boolean }
  | { t: 'join'; code: string; name?: string }
  | { t: 'quick'; name?: string; duel?: boolean }
  | { t: 'ready'; ready: boolean }
  | { t: 'leave' }
  | { t: 'input'; seq: number; mx: number; my: number }
  | { t: 'choose'; index: number }
  | { t: 'reroll' }
  | { t: 'ping'; ts: number }
  | { t: 'debug'; op: 'xp' | 'hurt' | 'time' | 'heal' | 'clearEnemies' | 'spawnNear'; slot?: number; value?: number };

export type ServerMsg =
  | { t: 'welcome'; token: string }
  | { t: 'room'; room: RoomInfo }
  | { t: 'start'; seed: number; matchId: string; tickRate: number; arenaW: number; arenaH: number; names: string[]; serverNow: number; endless?: boolean; duel?: boolean }
  | { t: 'ev'; events: SimEvent[] }
  | { t: 'choices'; level: number; choices: UpgradeOption[]; pending: number; rerolls: number; waiting: boolean; mateDone: boolean }
  | { t: 'play' }
  | { t: 'over'; summary: RunSummary; players: PlayerOverStat[]; rank: number; mode: 'coop' | 'endless' | 'duel'; duelScore?: [number, number] }
  | { t: 'left' }
  | { t: 'error'; code: string; message: string }
  | { t: 'pong'; ts: number; now: number };

export interface RankEntry {
  id: string;
  name: string;
  score: number;
  time: number;
  level: number;
  kills: number;
  victory: boolean;
  mode: 'solo' | 'coop';
  at: number;
  verified?: boolean;
  partners?: string[];
}

export interface PlayerSnap {
  slot: number;
  downed: boolean;
  eliminated: boolean;
  ai: boolean;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  aim: number;
  bladeAngle: number;
  invuln: number;
  shieldTimer: number;
  bleedOut: number;
  reviveProgress: number;
  speedMul: number;
  level: number;
  weapons: Record<WeaponId, number>;
  passives: Record<PassiveId, number>;
}

export interface EnemySnap {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  flash: number;
  ang: number;
  // 行为状态（蓄力/引线/狂暴）与剩余时间，远端要据此画预警
  state: number;
  timer: number;
}

export interface BulletSnap {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface MissileSnap {
  id: number;
  x: number;
  y: number;
  ang: number;
}

export interface EBulletSnap {
  id: number;
  x: number;
  y: number;
  r: number;
}

export interface GemSnap {
  id: number;
  kind: GemKind;
  x: number;
  y: number;
}

export interface PodSnap {
  id: number;
  x: number;
  y: number;
  progress: number;
  life: number;
}

export interface HazardSnap {
  id: number;
  x: number;
  y: number;
  r: number;
  life: number;
  maxLife: number;
}

export interface SnapshotData {
  tick: number;
  serverNow: number;
  phase: 0 | 1 | 2;
  victory: boolean;
  t: number;
  killScore: number;
  kills: number;
  level: number;
  xp: number;
  xpNext: number;
  players: PlayerSnap[];
  enemies: EnemySnap[];
  bullets: BulletSnap[];
  missiles: MissileSnap[];
  ebullets: EBulletSnap[];
  gems: GemSnap[];
  pods: PodSnap[];
  hazards: HazardSnap[];
  duel: DuelSnap;
}

// 1v1 决斗：回合 / 比分 / 回合阶段（0 交战 1 休息）/ 胜者（-1 未决出）
export interface DuelSnap {
  round: number;
  score0: number;
  score1: number;
  phase: number;
  breakT: number;
  winner: number;
}

export function buildSnapshot(sim: Sim, tick: number, serverNow: number, aiFlags?: boolean[]): SnapshotData {
  return {
    tick,
    serverNow,
    phase: sim.phase === 'levelup' ? 1 : sim.phase === 'over' ? 2 : 0,
    victory: sim.victory,
    t: sim.t,
    killScore: sim.killScore,
    kills: sim.kills,
    level: sim.players[0].level,
    xp: sim.players[0].xp,
    xpNext: sim.players[0].xpNext,
    players: sim.players.map((p) => {
      const weapons = {} as Record<WeaponId, number>;
      for (const id of WEAPON_ORDER) weapons[id] = p.weapons[id]?.lv ?? 0;
      const passives = {} as Record<PassiveId, number>;
      for (const id of PASSIVE_ORDER) passives[id] = p.passives[id] ?? 0;
      return {
        slot: p.slot,
        downed: p.downed,
        eliminated: p.eliminated,
        ai: aiFlags ? !!aiFlags[p.slot] : false,
        x: p.x,
        y: p.y,
        hp: p.hp,
        maxHp: p.maxHp,
        aim: p.aim,
        bladeAngle: p.bladeAngle,
        invuln: p.invuln,
        shieldTimer: p.shieldTimer,
        bleedOut: p.bleedOut,
        reviveProgress: p.reviveProgress,
        speedMul: p.speedMul,
        level: p.level,
        weapons,
        passives,
      };
    }),
    enemies: sim.enemies.filter(e => e.hp > 0 && e.ghost === undefined).map(e => ({
      id: e.id,
      kind: e.kind,
      x: e.x,
      y: e.y,
      hp: e.hp,
      maxHp: e.maxHp,
      flash: e.flash,
      ang: e.ang,
      state: e.state,
      timer: e.timer,
    })),
    bullets: sim.bullets.map(b => ({ id: b.id, x: b.x, y: b.y, vx: b.vx, vy: b.vy })),
    missiles: sim.missiles.map(m => ({ id: m.id, x: m.x, y: m.y, ang: m.ang })),
    ebullets: sim.ebullets.map(b => ({ id: b.id, x: b.x, y: b.y, r: b.r })),
    gems: sim.gems.map(g => ({ id: g.id, kind: g.kind, x: g.x, y: g.y })),
    pods: sim.pods.map(p => ({ id: p.id, x: p.x, y: p.y, progress: p.progress, life: p.life })),
    hazards: sim.hazards.map(h => ({ id: h.id, x: h.x, y: h.y, r: h.r, life: h.life, maxLife: h.maxLife })),
    duel: {
      round: sim.round,
      score0: sim.score[0],
      score1: sim.score[1],
      phase: sim.roundPhase === 'break' ? 1 : 0,
      breakT: sim.breakT,
      winner: sim.duelWinner,
    },
  };
}

class Writer {
  private buf: ArrayBuffer;
  private view: DataView;
  off = 0;

  constructor(initial = 65536) {
    this.buf = new ArrayBuffer(initial);
    this.view = new DataView(this.buf);
  }

  private ensure(extra: number): void {
    if (this.off + extra <= this.buf.byteLength) return;
    let size = this.buf.byteLength * 2;
    while (size < this.off + extra) size *= 2;
    const next = new ArrayBuffer(size);
    new Uint8Array(next).set(new Uint8Array(this.buf, 0, this.off));
    this.buf = next;
    this.view = new DataView(this.buf);
  }

  u8(v: number): void { this.ensure(1); this.view.setUint8(this.off, v & 0xff); this.off += 1; }
  u16(v: number): void { this.ensure(2); this.view.setUint16(this.off, Math.max(0, Math.min(65535, Math.round(v))), true); this.off += 2; }
  u32(v: number): void { this.ensure(4); this.view.setUint32(this.off, v >>> 0, true); this.off += 4; }
  f32(v: number): void { this.ensure(4); this.view.setFloat32(this.off, Number.isFinite(v) ? v : 0, true); this.off += 4; }
  f64(v: number): void { this.ensure(8); this.view.setFloat64(this.off, Number.isFinite(v) ? v : 0, true); this.off += 8; }

  finish(): ArrayBuffer {
    return this.buf.slice(0, this.off);
  }
}

class Reader {
  private view: DataView;
  off = 0;

  constructor(buf: ArrayBuffer) {
    this.view = new DataView(buf);
  }

  u8(): number { const v = this.view.getUint8(this.off); this.off += 1; return v; }
  u16(): number { const v = this.view.getUint16(this.off, true); this.off += 2; return v; }
  u32(): number { const v = this.view.getUint32(this.off, true); this.off += 4; return v; }
  f32(): number { const v = this.view.getFloat32(this.off, true); this.off += 4; return v; }
  f64(): number { const v = this.view.getFloat64(this.off, true); this.off += 8; return v; }

  get remaining(): number {
    return this.view.byteLength - this.off;
  }
}

export const SNAPSHOT_MAGIC = 0x5339;

export function encodeSnapshot(s: SnapshotData): ArrayBuffer {
  const w = new Writer();
  w.u16(SNAPSHOT_MAGIC);
  w.u8(PROTOCOL_VERSION);
  w.u8(s.phase);
  w.u8(s.victory ? 1 : 0);
  w.u8(s.players.length);
  w.u32(s.tick);
  w.f64(s.serverNow);
  w.f32(s.t);
  w.u32(s.killScore);
  w.u16(s.kills);
  w.u16(s.level);
  w.u16(s.xp);
  w.u16(s.xpNext);

  for (const p of s.players) {
    let flags = 0;
    if (p.downed) flags |= 1;
    if (p.eliminated) flags |= 2;
    if (p.ai) flags |= 4;
    w.u8(p.slot);
    w.u8(flags);
    w.f32(p.x);
    w.f32(p.y);
    w.f32(p.hp);
    w.f32(p.maxHp);
    w.f32(p.aim);
    w.f32(p.bladeAngle);
    w.f32(p.invuln);
    w.f32(p.shieldTimer);
    w.f32(p.bleedOut);
    w.f32(p.reviveProgress);
    w.f32(p.speedMul);
    for (const id of WEAPON_ORDER) w.u8(p.weapons[id] || 0);
    for (const id of PASSIVE_ORDER) w.u8(p.passives[id] || 0);
  }

  w.u16(s.enemies.length);
  for (const e of s.enemies) {
    w.u16(e.id);
    w.u8(ENEMY_KINDS.indexOf(e.kind));
    w.f32(e.x);
    w.f32(e.y);
    w.f32(e.hp);
    w.f32(e.maxHp);
    w.f32(e.flash);
    w.f32(e.ang);
    w.u8(e.state);
    w.u16(e.timer * 1000);
  }

  w.u16(s.bullets.length);
  for (const b of s.bullets) {
    w.u32(b.id);
    w.f32(b.x);
    w.f32(b.y);
    w.f32(b.vx);
    w.f32(b.vy);
  }

  w.u16(s.missiles.length);
  for (const m of s.missiles) {
    w.u32(m.id);
    w.f32(m.x);
    w.f32(m.y);
    w.f32(m.ang);
  }

  w.u16(s.ebullets.length);
  for (const b of s.ebullets) {
    w.u32(b.id);
    w.f32(b.x);
    w.f32(b.y);
    w.f32(b.r);
  }

  w.u16(s.gems.length);
  for (const g of s.gems) {
    w.u32(g.id);
    w.u8(GEM_KINDS.indexOf(g.kind));
    w.f32(g.x);
    w.f32(g.y);
  }

  w.u16(s.pods.length);
  for (const p of s.pods) {
    w.u32(p.id);
    w.f32(p.x);
    w.f32(p.y);
    w.f32(p.progress);
    w.f32(p.life);
  }

  w.u16(s.hazards.length);
  for (const h of s.hazards) {
    w.u32(h.id);
    w.f32(h.x);
    w.f32(h.y);
    w.f32(h.r);
    w.f32(h.life);
    w.f32(h.maxLife);
  }

  w.u16(s.duel.round);
  w.u8(s.duel.score0);
  w.u8(s.duel.score1);
  w.u8(s.duel.phase);
  w.f32(s.duel.breakT);
  w.u8(s.duel.winner + 1);

  return w.finish();
}

export function decodeSnapshot(buf: ArrayBuffer): SnapshotData {
  const r = new Reader(buf);
  if (r.u16() !== SNAPSHOT_MAGIC) throw new Error('bad snapshot magic');
  const ver = r.u8();
  if (ver !== PROTOCOL_VERSION) throw new Error('bad snapshot version');
  const phaseRaw = r.u8();
  const phase: 0 | 1 | 2 = phaseRaw === 1 ? 1 : phaseRaw === 2 ? 2 : 0;
  const victory = r.u8() !== 0;
  const playerCount = r.u8();
  const tick = r.u32();
  const serverNow = r.f64();
  const t = r.f32();
  const killScore = r.u32();
  const kills = r.u16();
  const level = r.u16();
  const xp = r.u16();
  const xpNext = r.u16();

  const players: PlayerSnap[] = [];
  for (let i = 0; i < playerCount; i++) {
    const slot = r.u8();
    const flags = r.u8();
    const x = r.f32();
    const y = r.f32();
    const hp = r.f32();
    const maxHp = r.f32();
    const aim = r.f32();
    const bladeAngle = r.f32();
    const invuln = r.f32();
    const shieldTimer = r.f32();
    const bleedOut = r.f32();
    const reviveProgress = r.f32();
    const speedMul = r.f32();
    const weapons = {} as Record<WeaponId, number>;
    for (const id of WEAPON_ORDER) weapons[id] = r.u8();
    const passives = {} as Record<PassiveId, number>;
    for (const id of PASSIVE_ORDER) passives[id] = r.u8();
    players.push({
      slot,
      downed: (flags & 1) !== 0,
      eliminated: (flags & 2) !== 0,
      ai: (flags & 4) !== 0,
      x, y, hp, maxHp, aim, bladeAngle,
      invuln, shieldTimer, bleedOut, reviveProgress, speedMul,
      level, weapons, passives,
    });
  }

  const enemyCount = r.u16();
  const enemies: EnemySnap[] = [];
  for (let i = 0; i < enemyCount; i++) {
    const id = r.u16();
    const kind = ENEMY_KINDS[r.u8()] || 'mite';
    const x = r.f32();
    const y = r.f32();
    const hp = r.f32();
    const maxHp = r.f32();
    const flash = r.f32();
    const ang = r.f32();
    const state = r.u8();
    const timer = r.u16() / 1000;
    enemies.push({ id, kind, x, y, hp, maxHp, flash, ang, state, timer });
  }

  const bulletCount = r.u16();
  const bullets: BulletSnap[] = [];
  for (let i = 0; i < bulletCount; i++) {
    bullets.push({ id: r.u32(), x: r.f32(), y: r.f32(), vx: r.f32(), vy: r.f32() });
  }

  const missileCount = r.u16();
  const missiles: MissileSnap[] = [];
  for (let i = 0; i < missileCount; i++) {
    missiles.push({ id: r.u32(), x: r.f32(), y: r.f32(), ang: r.f32() });
  }

  const ebCount = r.u16();
  const ebullets: EBulletSnap[] = [];
  for (let i = 0; i < ebCount; i++) {
    ebullets.push({ id: r.u32(), x: r.f32(), y: r.f32(), r: r.f32() });
  }

  const gemCount = r.u16();
  const gems: GemSnap[] = [];
  for (let i = 0; i < gemCount; i++) {
    const id = r.u32();
    const kind = GEM_KINDS[r.u8()] || 'gem';
    const x = r.f32();
    const y = r.f32();
    gems.push({ id, kind, x, y });
  }

  const podCount = r.u16();
  const pods: PodSnap[] = [];
  for (let i = 0; i < podCount; i++) {
    pods.push({ id: r.u32(), x: r.f32(), y: r.f32(), progress: r.f32(), life: r.f32() });
  }

  const hazardCount = r.u16();
  const hazards: HazardSnap[] = [];
  for (let i = 0; i < hazardCount; i++) {
    hazards.push({ id: r.u32(), x: r.f32(), y: r.f32(), r: r.f32(), life: r.f32(), maxLife: r.f32() });
  }

  const duel: DuelSnap = {
    round: r.u16(),
    score0: r.u8(),
    score1: r.u8(),
    phase: r.u8(),
    breakT: r.f32(),
    winner: r.u8() - 1,
  };

  return {
    tick, serverNow, phase, victory, t, killScore, kills, level, xp, xpNext,
    players, enemies, bullets, missiles, ebullets, gems, pods, hazards, duel,
  };
}
