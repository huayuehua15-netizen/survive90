import { ENEMIES } from '../core/config';
import type { Sim } from '../core/sim';
import type { Enemy, PlayerState } from '../core/sim';
import { INTERP_DELAY_MS } from './protocol';
import type {
  BulletSnap, EBulletSnap, EnemySnap, GemSnap, MissileSnap, PlayerSnap, SnapshotData,
} from './protocol';

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

function lerpAngle(a: number, b: number, k: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}

function lerpEntity<T extends { id: number }>(prevById: Map<number, T>, cur: T, k: number, posKeys: (keyof T)[]): T {
  const prev = prevById.get(cur.id);
  if (!prev || k >= 1) return { ...cur };
  const out = { ...cur };
  for (const key of posKeys) {
    (out as Record<keyof T, unknown>)[key] = lerp(Number(prev[key]), Number(cur[key]), k);
  }
  return out;
}

export function interpolateSnapshot(a: SnapshotData, b: SnapshotData, renderTime: number): SnapshotData {
  const span = b.serverNow - a.serverNow;
  const k = span > 0 ? Math.max(0, Math.min(1, (renderTime - a.serverNow) / span)) : 1;

  const enemyPrev = new Map<number, EnemySnap>();
  for (const e of a.enemies) enemyPrev.set(e.id, e);
  const bulletPrev = new Map<number, BulletSnap>();
  for (const x of a.bullets) bulletPrev.set(x.id, x);
  const missilePrev = new Map<number, MissileSnap>();
  for (const x of a.missiles) missilePrev.set(x.id, x);
  const ebPrev = new Map<number, EBulletSnap>();
  for (const x of a.ebullets) ebPrev.set(x.id, x);
  const gemPrev = new Map<number, GemSnap>();
  for (const x of a.gems) gemPrev.set(x.id, x);

  const enemies = b.enemies.map((cur) => {
    const prev = enemyPrev.get(cur.id);
    if (!prev) return { ...cur };
    return {
      ...cur,
      x: lerp(prev.x, cur.x, k),
      y: lerp(prev.y, cur.y, k),
      ang: lerpAngle(prev.ang, cur.ang, k),
    };
  });

  const players = b.players.map((cur, i) => {
    const prev: PlayerSnap | undefined = a.players.find(p => p.slot === cur.slot) || a.players[i];
    if (!prev) return { ...cur };
    return {
      ...cur,
      x: lerp(prev.x, cur.x, k),
      y: lerp(prev.y, cur.y, k),
      aim: lerpAngle(prev.aim, cur.aim, k),
      bladeAngle: lerpAngle(prev.bladeAngle, cur.bladeAngle, k),
      bleedOut: lerp(prev.bleedOut, cur.bleedOut, k),
      reviveProgress: lerp(prev.reviveProgress, cur.reviveProgress, k),
    };
  });

  return {
    ...b,
    t: lerp(a.t, b.t, k),
    players,
    enemies,
    bullets: b.bullets.map(x => lerpEntity(bulletPrev, x, k, ['x', 'y'])),
    missiles: b.missiles.map(x => lerpEntity(missilePrev, x, k, ['x', 'y', 'ang'])),
    ebullets: b.ebullets.map(x => lerpEntity(ebPrev, x, k, ['x', 'y'])),
    gems: b.gems.map(x => lerpEntity(gemPrev, x, k, ['x', 'y'])),
  };
}

// 时钟对齐 + 快照缓冲：远端实体延迟约 100ms 插值，消除 15Hz 快照顿挫
export class SnapshotBuffer {
  private snaps: SnapshotData[] = [];
  offsetMs = 0;
  private hasOffset = false;
  // 每帧会被渲染与预测各采样一次，60fps 重复插值 15Hz 快照没有意义；
  // 16ms 内复用结果，省掉每帧两次 Map 构建与数组分配（联机卡顿的主要来源之一）
  private cache: SnapshotData | null = null;
  private cacheAt = 0;

  reset(): void {
    this.snaps.length = 0;
    this.hasOffset = false;
    this.offsetMs = 0;
    this.cache = null;
    this.cacheAt = 0;
  }

  push(s: SnapshotData): void {
    if (this.snaps.length && s.serverNow < this.snaps[this.snaps.length - 1].serverNow - 500) return;
    this.snaps.push(s);
    if (this.snaps.length > 30) this.snaps.shift();
  }

  onPong(clientTs: number, serverNow: number, clientNow = Date.now()): void {
    const rtt = Math.max(0, clientNow - clientTs);
    const sample = serverNow - (clientTs + rtt / 2);
    this.offsetMs = this.hasOffset ? this.offsetMs * 0.8 + sample * 0.2 : sample;
    this.hasOffset = true;
  }

  latest(): SnapshotData | null {
    return this.snaps.length ? this.snaps[this.snaps.length - 1] : null;
  }

  sample(clientNow = Date.now()): SnapshotData | null {
    if (this.cache && clientNow - this.cacheAt < 16) return this.cache;
    const out = this.sampleUncached(clientNow);
    this.cache = out;
    this.cacheAt = clientNow;
    return out;
  }

  private sampleUncached(clientNow: number): SnapshotData | null {
    const n = this.snaps.length;
    if (n === 0) return null;
    if (n === 1) return this.snaps[0];
    const target = clientNow + this.offsetMs - INTERP_DELAY_MS;
    if (target <= this.snaps[0].serverNow) return this.snaps[0];
    for (let i = n - 1; i >= 1; i--) {
      const a = this.snaps[i - 1];
      const b = this.snaps[i];
      if (target >= a.serverNow && target <= b.serverNow) return interpolateSnapshot(a, b, target);
    }
    return this.snaps[n - 1];
  }
}

function applyPlayerState(p: PlayerState, s: PlayerSnap): void {
  p.slot = s.slot;
  p.x = s.x;
  p.y = s.y;
  p.hp = s.hp;
  p.maxHp = s.maxHp;
  p.downed = s.downed;
  p.eliminated = s.eliminated;
  p.ai = s.ai;
  p.aim = s.aim;
  p.bladeAngle = s.bladeAngle;
  p.invuln = s.invuln;
  p.shieldTimer = s.shieldTimer;
  p.bleedOut = s.bleedOut;
  p.reviveProgress = s.reviveProgress;
  p.speedMul = s.speedMul;
  p.level = s.level;
  p.weapons = {};
  for (const [id, lv] of Object.entries(s.weapons) as [keyof PlayerState['weapons'], number][]) {
    if (lv > 0) p.weapons[id] = { lv, t: 0 };
  }
  p.passives = {};
  for (const [id, lv] of Object.entries(s.passives) as [keyof PlayerState['passives'], number][]) {
    if (lv > 0) p.passives[id] = lv;
  }
}

// 把快照写进一个只做渲染的 Sim 实例，直接复用单人 WorldView / Hud 的绘制逻辑
export function applySnapshotToSim(renderSim: Sim, s: SnapshotData): void {
  renderSim.t = s.t;
  renderSim.killScore = s.killScore;
  renderSim.kills = s.kills;
  renderSim.victory = s.victory;
  renderSim.phase = s.phase === 1 ? 'levelup' : s.phase === 2 ? 'over' : 'playing';
  renderSim.round = s.duel.round;
  renderSim.score = [s.duel.score0, s.duel.score1];
  renderSim.roundPhase = s.duel.phase ? 'break' : 'fight';
  renderSim.breakT = s.duel.breakT;
  renderSim.duelWinner = s.duel.winner;

  for (const ps of s.players) {
    const target = renderSim.players[ps.slot];
    if (target) {
      applyPlayerState(target, ps);
      target.xp = s.xp;
      target.xpNext = s.xpNext;
    }
  }

  renderSim.enemies = s.enemies.map((e): Enemy => {
    const r = ENEMIES[e.kind];
    return {
      id: e.id,
      kind: e.kind,
      x: e.x,
      y: e.y,
      hp: e.hp,
      maxHp: e.maxHp,
      r: r.r,
      speed: 0,
      dmg: 0,
      score: 0,
      kx: 0,
      ky: 0,
      flash: e.flash,
      atkCd: 0,
      bladeT: 0,
      shootCd: 0,
      ang: e.ang,
      wob: 0,
      state: e.state,
      timer: e.timer,
    };
  });

  renderSim.bullets = s.bullets.map(b => ({
    id: b.id, owner: 0, x: b.x, y: b.y, vx: b.vx, vy: b.vy, r: 8, dmg: 0, pierce: 0, life: 1, hits: [],
  }));
  renderSim.missiles = s.missiles.map(m => ({
    id: m.id, owner: 0, x: m.x, y: m.y, ang: m.ang, target: 0, dmg: 0, radius: 0, life: 1,
  }));
  renderSim.ebullets = s.ebullets.map(b => ({
    id: b.id, x: b.x, y: b.y, vx: 0, vy: 0, r: b.r, dmg: 0, life: 1,
  }));
  renderSim.gems = s.gems.map(g => ({
    id: g.id, x: g.x, y: g.y, vx: 0, vy: 0, kind: g.kind, value: 0, age: 0, pull: false, pullBy: -1, sp: 0,
  }));
  renderSim.pods = s.pods.map(p => ({ id: p.id, x: p.x, y: p.y, progress: p.progress, life: p.life }));
  renderSim.hazards = s.hazards.map(h => ({ id: h.id, x: h.x, y: h.y, r: h.r, life: h.life, maxLife: h.maxLife, tick: 0 }));
}
