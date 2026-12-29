import { Rng } from './rng';
import {
  BOMBER,
  CHARGER,
  COOP,
  DURATION,
  DUEL,
  DUEL_OPENING_PASSIVES,
  DUEL_OPENING_WEAPONS,
  ENDLESS_CAP,
  ENDLESS_SPAWN_R,
  ELITE_RAGE,
  EVENTS,
  MAX_ENEMIES,
  MAX_SLOTS,
  PASSIVES,
  PLAYER_BASE,
  REROLLS,
  SHIELD_CD,
  WEAPONS,
  ENEMIES,
  hpScale,
  dmgScale,
  speedScale,
  spawnRate,
  xpForLevel,
} from './config';
import type { EnemyKind, GemKind, WeaponId, PassiveId, Mode, DealId } from './config';
import { rollUpgrades, applyUpgrade, ownedSlots, applyPassive } from './upgrades';
import type { UpgradeOption } from './upgrades';
import { updateWeapons } from './weapons';

export type DmgSource = WeaponId;
export type Phase = 'playing' | 'levelup' | 'over';

export interface WeaponSlot {
  lv: number;
  t: number;
}

export interface PlayerState {
  slot: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  r: number;
  level: number;
  xp: number;
  xpNext: number;
  invuln: number;
  regen: number;
  speedMul: number;
  dmgMul: number;
  rateMul: number;
  pickupMul: number;
  xpMul: number;
  crit: number;
  critMul: number;
  armor: number;
  shieldTimer: number;
  // 取舍卡：受到的伤害倍率（玻璃大炮）与每秒生命流失（狂战回路）
  dmgTakenMul: number;
  drain: number;
  moveX: number;
  moveY: number;
  aim: number;
  aimT: number;
  bladeAngle: number;
  weapons: Partial<Record<WeaponId, WeaponSlot>>;
  passives: Partial<Record<PassiveId, number>>;
  deals: Partial<Record<DealId, boolean>>;
  // 双人合作状态：倒地可爬、队友近身扶起、流血耗尽或全员倒地则出局
  downed: boolean;
  eliminated: boolean;
  bleedOut: number;
  reviveProgress: number;
  kills: number;
  damageDealt: number;
  ai: boolean;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  r: number;
  speed: number;
  dmg: number;
  score: number;
  kx: number;
  ky: number;
  flash: number;
  atkCd: number;
  bladeT: number;
  shootCd: number;
  ang: number;
  wob: number;
  // 行为状态机：0 常规 / 1 蓄力（冲锋者）或点燃引线（自爆虫）/ 2 冲刺 / 3 后摇；母体：1 = 狂暴阶段
  state: number;
  timer: number;
  // 1v1 决斗：幻影对手（值为玩家槽位），只当靶子，不参与 AI / 渲染 / 快照
  ghost?: number;
}

export interface Bullet {
  id: number;
  owner: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  dmg: number;
  pierce: number;
  life: number;
  hits: number[];
  boom?: number;
}

export interface Missile {
  id: number;
  owner: number;
  x: number;
  y: number;
  ang: number;
  target: number;
  dmg: number;
  radius: number;
  life: number;
}

export interface EBullet {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  dmg: number;
  life: number;
}

export interface Gem {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  kind: GemKind;
  value: number;
  age: number;
  pull: boolean;
  pullBy: number;
  sp: number;
}

// 补给舱：站在原地读条开启，开出一堆宝石与回血
export interface Pod {
  id: number;
  x: number;
  y: number;
  progress: number;
  life: number;
}

// 危险区：圆形区域，站在里面会持续掉血
export interface Hazard {
  id: number;
  x: number;
  y: number;
  r: number;
  life: number;
  maxLife: number;
  tick: number;
}

export type SimEvent =
  | { type: 'hit'; x: number; y: number; amount: number; crit: boolean; src: DmgSource; slot?: number }
  | { type: 'death'; x: number; y: number; kind: EnemyKind }
  | { type: 'blast'; x: number; y: number; r: number }
  | { type: 'roundEnd'; winner: number; score0: number; score1: number }
  | { type: 'podopen'; x: number; y: number }
  | { type: 'enrage'; x: number; y: number }
  | { type: 'hurt'; amount: number; slot?: number; from?: number }
  | { type: 'block'; x: number; y: number; slot?: number }
  | { type: 'pickup'; x: number; y: number; kind: GemKind; value: number; slot?: number }
  | { type: 'shoot'; weapon: WeaponId; slot?: number }
  | { type: 'zap'; pts: number[]; slot?: number }
  | { type: 'boom'; x: number; y: number; r: number }
  | { type: 'fuse'; x: number; y: number; out: WeaponId; slot?: number }
  | { type: 'levelup'; level: number; slot?: number }
  | { type: 'reroll'; left: number; slot?: number }
  | { type: 'alert'; text: string }
  | { type: 'down'; slot: number; x: number; y: number }
  | { type: 'revive'; x: number; y: number; slot: number }
  | { type: 'eliminated'; slot: number }
  | { type: 'win' }
  | { type: 'die'; slot?: number };

export interface RunSummary {
  score: number;
  kills: number;
  level: number;
  time: number;
  hp: number;
  victory: boolean;
  killScore: number;
  levelScore: number;
  hpScore: number;
  timeScore: number;
  clearScore: number;
  mode: Mode;
}

function freshPlayer(slot = 0): PlayerState {
  return {
    slot,
    x: 0,
    y: 0,
    hp: PLAYER_BASE.hp,
    maxHp: PLAYER_BASE.hp,
    r: PLAYER_BASE.r,
    level: 1,
    xp: 0,
    xpNext: xpForLevel(1),
    invuln: 0,
    regen: 0,
    speedMul: 1,
    dmgMul: 1,
    rateMul: 1,
    pickupMul: 1,
    xpMul: 1,
    crit: PLAYER_BASE.crit,
    critMul: PLAYER_BASE.critMul,
    armor: 0,
    shieldTimer: 0,
    dmgTakenMul: 1,
    drain: 0,
    moveX: 0,
    moveY: 0,
    aim: -Math.PI / 2,
    aimT: 0,
    bladeAngle: 0,
    weapons: {},
    passives: {},
    deals: {},
    downed: false,
    eliminated: false,
    bleedOut: 0,
    reviveProgress: 0,
    kills: 0,
    damageDealt: 0,
    ai: false,
  };
}

export interface SimOptions {
  width: number;
  height: number;
  duration?: number;
  seed?: number;
  players?: number;
  mode?: Mode;
}

export class Sim {
  readonly w: number;
  readonly h: number;
  readonly duration: number;
  readonly spawnR: number;
  // 场上敌人上限：双人场更大更挤，单独放宽
  maxEnemies: number;
  private spawnMul: number;
  readonly mode: Mode;
  readonly endless: boolean;
  readonly duel: boolean;
  playerCount: number;

  // 1v1 决斗状态：回合、比分、回合阶段（fight / break）、胜者
  round = 1;
  roundPhase: 'fight' | 'break' = 'fight';
  breakT = 0;
  score: [number, number] = [0, 0];
  duelWinner = -1;
  duelDamage: [number, number] = [0, 0];
  roundTime = 0;

  rng: Rng;
  tick = 0;
  phase: Phase = 'over';
  t = 0;
  players: PlayerState[];
  enemies: Enemy[] = [];
  bullets: Bullet[] = [];
  missiles: Missile[] = [];
  ebullets: EBullet[] = [];
  gems: Gem[] = [];
  pods: Pod[] = [];
  hazards: Hazard[] = [];
  choicesBy: UpgradeOption[][] = [[]];
  pendingBy: number[] = [0];
  rerollsBy: number[] = [REROLLS];
  kills = 0;
  killScore = 0;
  victory = false;
  reviveUsed = false;
  events: SimEvent[] = [];

  private spawnAcc = 0;
  private scriptIdx = 0;
  private eventQueue: { t: number; kind: 'pod' | 'hazard' }[] = [];
  private nextSurge = 105;
  private nextElite = 120;
  private wave = 0;
  private nextId = 1;
  private nextEntityId = 1;

  constructor(opts: SimOptions) {
    this.w = opts.width;
    this.h = opts.height;
    this.duration = opts.duration ?? DURATION;
    this.playerCount = opts.players === 2 ? 2 : 1;
    this.mode = opts.mode ?? (this.playerCount === 2 ? 'coop' : 'solo');
    this.endless = this.mode === 'endless';
    this.duel = this.mode === 'duel';
    if (this.endless) this.duration = opts.duration ?? ENDLESS_CAP;
    if (this.duel) this.duration = opts.duration ?? DUEL.DURATION;
    // 地图大于屏幕时，敌人从视野外一圈刷出，避免长距离赶路
    this.spawnR = this.playerCount === 2
      ? Math.min(Math.hypot(this.w, this.h) / 2 + COOP.SPAWN_MARGIN, 900)
      : Math.min(Math.hypot(this.w, this.h) / 2 + 70, ENDLESS_SPAWN_R);
    this.maxEnemies = this.playerCount === 2 ? COOP.MAX_ENEMIES : MAX_ENEMIES;
    this.spawnMul = this.playerCount === 2 ? COOP.SPAWN_MUL : 1;
    if (this.duel) {
      this.maxEnemies = DUEL.MAX_ENEMIES;
      this.spawnMul = DUEL.SPAWN_MUL;
    }
    this.rng = new Rng(opts.seed ?? 1);
    this.players = this.makePlayers(this.playerCount);
  }

  // 单人兼容入口：永远指向 0 号玩家
  get player(): PlayerState {
    return this.players[0];
  }

  get choices(): UpgradeOption[] {
    return this.choicesBy[0] || [];
  }

  get pending(): number {
    return this.pendingBy[0] || 0;
  }

  get rerolls(): number {
    return this.rerollsBy[0] || 0;
  }

  private makePlayers(count: number): PlayerState[] {
    const arr: PlayerState[] = [];
    for (let i = 0; i < count; i++) arr.push(freshPlayer(i));
    return arr;
  }

  allocEntityId(): number {
    return this.nextEntityId++;
  }

  start(seed: number = Math.floor(Math.random() * 0x7fffffff), playerCount?: number): void {
    if (playerCount !== undefined) this.playerCount = playerCount === 2 ? 2 : 1;
    this.maxEnemies = this.playerCount === 2 ? COOP.MAX_ENEMIES : MAX_ENEMIES;
    this.spawnMul = this.playerCount === 2 ? COOP.SPAWN_MUL : 1;
    if (this.duel) {
      this.maxEnemies = DUEL.MAX_ENEMIES;
      this.spawnMul = DUEL.SPAWN_MUL;
    }
    this.rng = new Rng(seed);
    this.phase = 'playing';
    this.t = 0;
    this.players = this.makePlayers(this.playerCount);
    for (const p of this.players) {
      p.weapons.pulse = { lv: 1, t: 0.2 };
      if (this.playerCount === 2) {
        // 双人开局左右错开站位，避免叠在一起
        p.x = p.slot === 0 ? -80 : 80;
        p.y = 0;
      }
    }
    this.enemies = [];
    this.bullets = [];
    this.missiles = [];
    this.ebullets = [];
    this.gems = [];
    this.pods = [];
    this.hazards = [];
    this.eventQueue = this.planEvents();
    this.choicesBy = this.players.map(() => []);
    this.pendingBy = this.players.map(() => 0);
    this.rerollsBy = this.players.map(() => REROLLS);
    this.kills = 0;
    this.killScore = 0;
    this.victory = false;
    this.reviveUsed = false;
    this.events = [];
    this.spawnAcc = 0;
    this.scriptIdx = 0;
    this.nextSurge = 105;
    this.nextElite = 120;
    this.wave = 0;
    this.nextId = 1;
    this.nextEntityId = 1;
    if (this.duel) {
      this.score = [0, 0];
      this.duelWinner = -1;
      this.duelDamage = [0, 0];
      this.round = 1;
      this.roundPhase = 'fight';
      this.breakT = 0;
      this.roundTime = 0;
      this.scriptIdx = SCRIPT.length;
      this.beginRound();
    }
  }

  setMove(x: number, y: number, slot = 0): void {
    const p = this.players[slot];
    if (!p) return;
    p.moveX = Number.isFinite(x) ? x : 0;
    p.moveY = Number.isFinite(y) ? y : 0;
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  get timeLeft(): number {
    return Math.max(0, this.duration - this.t);
  }

  // HUD 计时：限时模式显示剩余时间，无尽模式显示已生存时间
  get clock(): number {
    return this.endless ? Math.floor(this.t) : this.timeLeft;
  }

  get auraRadius(): number {
    return this.auraRadiusFor(0);
  }

  auraRadiusFor(slot: number): number {
    const p = this.players[slot];
    if (!p || p.downed || p.eliminated) return 0;
    const w = p.weapons.aura;
    const v = p.weapons.vortex;
    const auraR = w ? WEAPONS.aura.levels[w.lv - 1].radius ?? 0 : 0;
    const vortexR = v ? WEAPONS.vortex.levels[v.lv - 1].radius ?? 0 : 0;
    return Math.max(auraR, vortexR);
  }

  activeAuras(): { x: number; y: number; r: number }[] {
    const out: { x: number; y: number; r: number }[] = [];
    for (let i = 0; i < this.players.length; i++) {
      const r = this.auraRadiusFor(i);
      if (r > 0) out.push({ x: this.players[i].x, y: this.players[i].y, r });
    }
    return out;
  }

  get liveScore(): number {
    const timeScore = Math.floor(Math.min(this.t, this.duration)) * 8;
    const levelScore = this.players[0].level * 40;
    let hpSum = 0;
    for (const p of this.players) {
      if (!p.eliminated && !p.downed) hpSum += Math.round(p.hp);
    }
    const hpScore = this.playerCount === 1 ? Math.round(this.player.hp) * 2 : hpSum * 2;
    const clearScore = this.victory ? 500 : 0;
    return this.killScore + timeScore + levelScore + hpScore + clearScore;
  }

  get summary(): RunSummary {
    const time = Math.min(this.t, this.duration);
    const timeScore = Math.floor(time) * 8;
    const levelScore = this.players[0].level * 40;
    let hpSum = 0;
    for (const p of this.players) {
      if (!p.eliminated && !p.downed) hpSum += Math.round(p.hp);
    }
    const hpScore = this.playerCount === 1 ? Math.round(this.player.hp) * 2 : hpSum * 2;
    const clearScore = this.victory ? 500 : 0;
    return {
      score: this.liveScore,
      kills: this.kills,
      level: this.players[0].level,
      time,
      // 双人结算的「存活生命合计」要和 hpScore 用的是同一个数，否则面板上 104 却 +328
      hp: this.playerCount === 1 ? Math.round(this.player.hp) : hpSum,
      victory: this.victory,
      killScore: this.killScore,
      levelScore,
      hpScore,
      timeScore,
      clearScore,
      mode: this.mode,
    };
  }

  step(dt: number): void {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.duel) {
      this.roundTime += dt;
      // 回合间休息：只倒计时，清场后自动开下一回合
      if (this.roundPhase === 'break') {
        this.clearField();
        this.breakT -= dt;
        if (this.breakT <= 0) this.beginRound();
        return;
      }
    }
    this.t = Math.min(this.t + dt, this.duration);

    this.updatePlayers(dt);
    updateWeapons(this, dt);
    this.updateSpawn(dt);
    this.updateEvents(dt);
    this.updateEnemies(dt);
    this.updateBullets(dt);
    this.updateEBullets(dt);
    this.updateGems(dt);
    if (this.enemies.some(e => e.hp <= 0)) this.enemies = this.enemies.filter(e => e.hp > 0);
    // 决斗：血量归零的在帧末统一判负；同一帧双双倒下算平局（重赛本回合）
    if (this.duel && this.roundPhase === 'fight') {
      const a = this.players[0].hp <= 0;
      const b = this.players[1].hp <= 0;
      if (a || b) this.finishRound(a && b ? -1 : a ? 1 : 0);
    }
    // 决斗：回合在更新途中结束（被击倒）时，等这一帧的更新全部走完再清场，避免遍历中被替换的数组
    if (this.duel && this.roundPhase === 'break') this.clearField();

    if (this.phase === 'playing' && this.playerCount === 2 && !this.hasActivePlayer()) this.finish(false);
    // 无尽模式跑满 60 分钟按“结束”处理，不算通关
    if (this.phase === 'playing' && this.t >= this.duration) {
      if (this.duel) this.finishRound(this.duelTimeWinner());
      else this.finish(!this.endless);
    }
  }

  choose(index: number, slot = 0): boolean {
    if (this.phase !== 'levelup') return false;
    const choices = this.choicesBy[slot];
    const o = choices ? choices[index] : undefined;
    if (!o || (this.pendingBy[slot] ?? 0) <= 0) return false;
    const p = this.players[slot] || this.player;
    const isNew = o.kind === 'weapon'
      ? !p.weapons[o.id as WeaponId]
      : o.kind === 'passive' ? !(p.passives[o.id as PassiveId] ?? 0) : false;
    if (isNew && ownedSlots(p) >= MAX_SLOTS) return false;
    applyUpgrade(this, o, slot);
    this.pendingBy[slot]--;
    if (this.pendingBy[slot] > 0) {
      this.choicesBy[slot] = rollUpgrades(this, slot);
    } else {
      this.choicesBy[slot] = [];
    }
    if (!this.anyPending()) {
      this.choicesBy = this.choicesBy.map(() => []);
      this.phase = 'playing';
    }
    return true;
  }

  reroll(slot = 0): boolean {
    if (this.phase !== 'levelup' || (this.rerollsBy[slot] ?? 0) <= 0 || (this.pendingBy[slot] ?? 0) <= 0) return false;
    this.rerollsBy[slot]--;
    this.choicesBy[slot] = rollUpgrades(this, slot);
    this.events.push({ type: 'reroll', left: this.rerollsBy[slot], slot });
    return true;
  }

  // 兜底：替某位玩家自动选掉一次升级（断线托管 / 超时 / 脚本用），保证不会卡在选卡阶段
  autoPick(slot = 0): boolean {
    if (this.phase !== 'levelup' || (this.pendingBy[slot] ?? 0) <= 0) return false;
    if (!this.choicesBy[slot] || this.choicesBy[slot].length === 0) this.choicesBy[slot] = rollUpgrades(this, slot);
    const n = this.choicesBy[slot].length;
    for (let i = 0; i < n; i++) {
      if (this.choose(i, slot)) return true;
    }
    // 理论上走不到：三张卡都选不了时直接扣掉这一次待选，避免整局卡死
    this.pendingBy[slot]--;
    this.choicesBy[slot] = [];
    if (!this.anyPending()) {
      this.choicesBy = this.choicesBy.map(() => []);
      this.phase = 'playing';
    }
    return true;
  }

  // 激励广告复活：每局一次，回到 playing、回 50% 血、清弹幕并震开周围敌人
  revive(): boolean {
    if (this.phase !== 'over' || this.victory || this.reviveUsed || this.playerCount !== 1) return false;
    const p = this.player;
    this.reviveUsed = true;
    p.hp = Math.max(1, Math.round(p.maxHp * 0.5));
    p.invuln = 2.5;
    p.downed = false;
    p.eliminated = false;
    p.bleedOut = 0;
    p.reviveProgress = 0;
    p.moveX = 0;
    p.moveY = 0;
    this.pendingBy[0] = 0;
    this.choicesBy[0] = [];
    this.victory = false;
    this.phase = 'playing';

    for (const e of this.enemies) {
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 420) {
        const push = (420 - d) * 1.2;
        e.kx += (dx / d) * push * 6;
        e.ky += (dy / d) * push * 6;
        if (d < 220) {
          e.hp -= Math.max(60, p.maxHp);
          if (e.hp <= 0) this.kill(e, 0);
        }
      }
    }
    if (this.enemies.some(e => e.hp <= 0)) this.enemies = this.enemies.filter(e => e.hp > 0);
    this.ebullets = [];
    this.events.push({ type: 'revive', x: p.x, y: p.y, slot: 0 });
    this.alert('续命成功，再战到底');
    return true;
  }

  choicesFor(slot: number): UpgradeOption[] {
    return this.choicesBy[slot] || [];
  }

  pendingFor(slot: number): number {
    return this.pendingBy[slot] || 0;
  }

  rerollsFor(slot: number): number {
    return this.rerollsBy[slot] || 0;
  }

  // slot：索敌方。决斗里会跳过自己的幻影对手（它就在自己脚下），但会把对手的幻影当目标
  nearestEnemy(x: number, y: number, maxDist: number, skip?: number[], slot = -1): Enemy | null {
    let best: Enemy | null = null;
    let bestD = maxDist * maxDist;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      if (e.ghost !== undefined && e.ghost === slot) continue;
      if (skip && skip.indexOf(e.id) >= 0) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  enemyById(id: number): Enemy | null {
    if (!id) return null;
    for (const e of this.enemies) if (e.id === id && e.hp > 0) return e;
    return null;
  }

  pickEnemies(x: number, y: number, maxDist: number, count: number): Enemy[] {
    const pool: Enemy[] = [];
    const max2 = maxDist * maxDist;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      if (dx * dx + dy * dy <= max2) pool.push(e);
    }
    const out: Enemy[] = [];
    while (out.length < count && pool.length > 0) {
      const i = this.rng.int(pool.length);
      out.push(pool[i]);
      pool.splice(i, 1);
    }
    return out;
  }

  hit(e: Enemy, base: number, src: DmgSource, kx = 0, ky = 0, knock = 0, owner = 0): void {
    if (e.hp <= 0) return;
    const p = this.players[owner] || this.player;
    const crit = this.rng.next() < p.crit;
    const dmg = Math.max(1, Math.round(base * p.dmgMul * (crit ? p.critMul : 1)));
    // 决斗：幻影对手代表另一名玩家，伤害直接结算到本人
    if (e.ghost !== undefined) {
      this.duelHit(e.ghost, owner, dmg, src, crit);
      e.hp = this.players[e.ghost].hp;
      return;
    }
    p.damageDealt += Math.min(Math.max(0, e.hp), dmg);
    e.hp -= dmg;
    e.flash = 0.09;
    if (knock) {
      const k = knock * ENEMIES[e.kind].knock;
      e.kx += kx * k;
      e.ky += ky * k;
    }
    this.events.push({
      type: 'hit',
      x: e.x + this.rng.range(-6, 6),
      y: e.y - e.r * 0.6,
      amount: dmg,
      crit,
      src,
      slot: owner,
    });
    if (e.hp <= 0) this.kill(e, owner);
  }

  hurt(amount: number, slot = 0, from = -1): void {
    const p = this.players[slot];
    if (!p || this.phase !== 'playing' || p.invuln > 0 || p.downed || p.eliminated || p.hp <= 0) return;
    if (this.duel && this.roundPhase !== 'fight') return;

    const phaseLv = p.passives.phase ?? 0;
    if (phaseLv > 0 && p.shieldTimer <= 0) {
      p.shieldTimer = SHIELD_CD[phaseLv];
      p.invuln = 0.4;
      this.events.push({ type: 'block', x: p.x, y: p.y, slot });
      return;
    }

    const dmg = Math.max(1, Math.round(amount * p.dmgTakenMul - p.armor));
    p.hp -= dmg;
    p.invuln = this.duel ? DUEL.HIT_INVULN : 0.55;
    this.events.push({ type: 'hurt', amount: dmg, slot, from });
    if (p.hp <= 0) {
      p.hp = 0;
      // 决斗：血量归零先记下，帧末统一判负（同一帧双双倒下算平局）
      if (this.duel) return;
      if (this.playerCount === 1) {
        this.phase = 'over';
        this.victory = false;
        this.events.push({ type: 'die', slot });
      } else {
        this.enterDowned(p);
      }
    }
  }

  alert(text: string): void {
    this.events.push({ type: 'alert', text });
  }

  spawnEnemy(kind: EnemyKind, x: number, y: number, hpMul = 1): Enemy {
    const def = ENEMIES[kind];
    const hp = def.hp * hpScale(this.t) * hpMul;
    const tgt = this.playerCount === 1 ? this.player : this.nearestTarget(x, y);
    const tx = tgt.x;
    const ty = tgt.y;
    const e: Enemy = {
      id: this.nextId++,
      kind,
      x,
      y,
      hp,
      maxHp: hp,
      r: def.r,
      speed: def.speed * speedScale(this.t) * this.rng.range(0.92, 1.08),
      dmg: def.dmg * dmgScale(this.t),
      score: def.score,
      kx: 0,
      ky: 0,
      flash: 0,
      atkCd: 0,
      bladeT: 0,
      shootCd: this.rng.range(0.8, 2.4),
      ang: Math.atan2(ty - y, tx - x),
      wob: this.rng.range(0, Math.PI * 2),
      state: 0,
      timer: 0,
    };
    this.enemies.push(e);
    return e;
  }

  // 出怪中心：单人就是玩家；双人在大地图上随机挑一个存活玩家，
  // 这样两人跑散后各自身边都有压力，不会都往中间挤
  private spawnAnchor(): { x: number; y: number } {
    if (this.playerCount === 1) return { x: this.player.x, y: this.player.y };
    const active = this.players.filter(p => !p.eliminated);
    if (!active.length) return { x: 0, y: 0 };
    const i = Math.min(active.length - 1, Math.floor(this.rng.next() * active.length));
    return { x: active[i].x, y: active[i].y };
  }

  spawnAt(kind: EnemyKind, angle: number, distMul = 1): Enemy {
    // 决斗：单屏竞技场没有场外，野怪从场地边缘刷入
    if (this.duel) {
      const pt = this.duelEdgePoint();
      return this.spawnEnemy(kind, pt.x, pt.y);
    }
    const r = this.spawnR * distMul + this.rng.range(-24, 24);
    const a = this.spawnAnchor();
    return this.spawnEnemy(kind, a.x + Math.cos(angle) * r, a.y + Math.sin(angle) * r);
  }

  spawnArc(kind: EnemyKind, n: number, angle: number, spread: number, distMul = 1): void {
    for (let i = 0; i < n; i++) this.spawnAt(kind, angle + this.rng.range(-spread, spread), distMul);
  }

  spawnRing(kind: EnemyKind, n: number, distMul: number): void {
    if (this.duel) {
      for (let i = 0; i < n; i++) this.spawnAt(kind, 0);
      return;
    }
    const a0 = this.rng.range(0, Math.PI * 2);
    const r = this.spawnR * distMul;
    const c = this.spawnAnchor();
    const cx = c.x;
    const cy = c.y;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * Math.PI * 2 + this.rng.range(-0.05, 0.05);
      this.spawnEnemy(kind, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
  }

  addXp(v: number, slot = 0): void {
    const collector = this.players[slot] || this.player;
    // 决斗：经验各自独立，不共享等级
    if (this.duel) {
      if (this.roundPhase !== 'fight' || collector.hp <= 0) return;
      collector.xp += v * collector.xpMul;
      let up = 0;
      while (collector.xp >= collector.xpNext) {
        collector.xp -= collector.xpNext;
        collector.level++;
        collector.xpNext = xpForLevel(collector.level);
        up++;
      }
      if (up > 0) {
        collector.hp = Math.min(collector.maxHp, collector.hp + DUEL.LEVEL_HEAL * up);
        this.pendingBy[slot] += up;
      }
      if (this.anyPending()) {
        if (this.phase === 'playing') this.phase = 'levelup';
        // 同一帧里两人都可能升级：谁的卡还没发就补发谁的，不能只发给先升级的一方
        for (let i = 0; i < this.players.length; i++) {
          if (this.pendingBy[i] > 0 && this.choicesBy[i].length === 0) this.choicesBy[i] = rollUpgrades(this, i);
        }
        this.events.push({ type: 'levelup', level: collector.level, slot });
      }
      return;
    }
    const lead = this.players[0];
    lead.xp += v * collector.xpMul;
    let gained = 0;
    while (lead.xp >= lead.xpNext) {
      lead.xp -= lead.xpNext;
      lead.level++;
      lead.xpNext = xpForLevel(lead.level);
      gained++;
    }
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.xp = lead.xp;
      p.xpNext = lead.xpNext;
      p.level = lead.level;
      if (gained > 0 && !p.eliminated) {
        p.hp = Math.min(p.maxHp, p.hp + 10 * gained);
        this.pendingBy[i] += gained;
      }
    }
    if (this.anyPending() && this.phase === 'playing') {
      this.phase = 'levelup';
      this.rollChoicesForPending();
      this.events.push({ type: 'levelup', level: lead.level, slot: 0 });
    }
  }

  private finish(victory: boolean): void {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.victory = victory;
    this.choicesBy = this.choicesBy.map(() => []);
    this.events.push(victory ? { type: 'win' } : { type: 'die' });
  }

  // ===== 1v1 决斗 =====

  // 开一个新回合：清场、双方回到出生点、装备重置、发随机开局补给、重建幻影对手
  private beginRound(): void {
    this.t = 0;
    this.roundPhase = 'fight';
    this.breakT = 0;
    this.enemies = [];
    this.bullets = [];
    this.missiles = [];
    this.ebullets = [];
    this.gems = [];
    this.pods = [];
    this.hazards = [];
    this.spawnAcc = 0;
    this.eventQueue = this.planEvents();
    this.choicesBy = this.players.map(() => []);
    this.pendingBy = this.players.map(() => 0);
    // 本回合补给双方拿到同一件（开局公平；每回合随机换）
    const gift = this.rollOpening();
    let giftName = '';
    for (const p of this.players) {
      const slot = p.slot;
      Object.assign(p, freshPlayer(slot));
      p.maxHp = Math.round(p.maxHp * DUEL.HP_MUL);
      p.hp = p.maxHp;
      p.x = slot === 0 ? -DUEL.SPAWN_X : DUEL.SPAWN_X;
      p.y = 0;
      p.invuln = DUEL.START_INVULN;
      p.aim = slot === 0 ? 0 : Math.PI;
      p.weapons.pulse = { lv: 1, t: 0.2 };
      giftName = this.giveOpening(p, gift);
    }
    this.spawnGhosts();
    this.alert(`第 ${this.round} 回合 · 本回合补给：${giftName}`);
  }

  // 随机一把非初始武器或一个被动
  private rollOpening(): WeaponId | PassiveId {
    const total = DUEL_OPENING_WEAPONS.length + DUEL_OPENING_PASSIVES.length;
    const i = this.rng.int(total);
    return i < DUEL_OPENING_WEAPONS.length ? DUEL_OPENING_WEAPONS[i] : DUEL_OPENING_PASSIVES[i - DUEL_OPENING_WEAPONS.length];
  }

  // 开局补给：发一把非初始武器 Lv1 或一个被动 Lv1
  private giveOpening(p: PlayerState, id: WeaponId | PassiveId): string {
    if ((DUEL_OPENING_WEAPONS as string[]).indexOf(id) >= 0) {
      p.weapons[id as WeaponId] = { lv: 1, t: 0.3 };
      return WEAPONS[id as WeaponId].name;
    }
    p.passives[id as PassiveId] = 1;
    applyPassive(p, id as PassiveId);
    return PASSIVES[id as PassiveId].name;
  }

  private spawnGhosts(): void {
    for (const p of this.players) {
      this.enemies.push({
        id: this.nextId++, kind: 'duelist', x: p.x, y: p.y, hp: p.hp, maxHp: p.maxHp, r: p.r + 4,
        speed: 0, dmg: 0, score: 0, kx: 0, ky: 0, flash: 0, atkCd: 0, bladeT: 0, shootCd: 99,
        ang: p.aim, wob: 0, state: 0, timer: 0, ghost: p.slot,
      });
    }
  }

  // 玩家武器命中幻影对手：伤害结算到对方身上，并计入造成伤害统计
  private duelHit(slot: number, owner: number, dmg: number, src: DmgSource, crit: boolean): void {
    const tp = this.players[slot];
    const op = this.players[owner];
    if (!tp || !op || tp.eliminated || tp.hp <= 0 || this.roundPhase !== 'fight') return;
    this.events.push({ type: 'hit', x: tp.x + this.rng.range(-6, 6), y: tp.y - 12, amount: dmg, crit, src, slot: owner });
    const before = tp.hp;
    this.hurt(dmg, slot, owner);
    const dealt = Math.max(0, before - tp.hp);
    if (dealt > 0) {
      op.damageDealt += dealt;
      this.duelDamage[owner] += dealt;
    }
  }

  // 回合时间到：血量百分比高者胜，完全相同判平局
  private duelTimeWinner(): number {
    const a = this.players[0];
    const b = this.players[1];
    const ra = a.hp / a.maxHp;
    const rb = b.hp / b.maxHp;
    if (Math.abs(ra - rb) < 1e-6) return -1;
    return ra > rb ? 0 : 1;
  }

  private finishRound(winner: number): void {
    if (!this.duel || this.roundPhase !== 'fight') return;
    this.roundPhase = 'break';
    this.breakT = DUEL.BREAK;
    this.choicesBy = this.players.map(() => []);
    this.pendingBy = this.players.map(() => 0);
    if (this.phase === 'levelup') this.phase = 'playing';
    if (winner >= 0) this.score[winner]++;
    this.events.push({ type: 'roundEnd', winner, score0: this.score[0], score1: this.score[1] });
    if (winner >= 0 && this.score[winner] >= DUEL.WINS) {
      this.duelWinner = winner;
      this.phase = 'over';
      this.victory = winner === 0;
      this.events.push({ type: 'win' });
      return;
    }
    // 平局（同归于尽）不记分、不加回合数：原回合重赛
    if (winner >= 0) this.round++;
  }

  // 清掉场上的野怪、弹幕、宝石与事件物
  private clearField(): void {
    this.enemies = [];
    this.bullets = [];
    this.missiles = [];
    this.ebullets = [];
    this.gems = [];
    this.pods = [];
    this.hazards = [];
  }

  // 场地边缘随机一点（决斗野怪出生点）
  private duelEdgePoint(): { x: number; y: number } {
    const m = DUEL.EDGE_MARGIN;
    const hw = Math.max(20, this.w / 2 - m);
    const hh = Math.max(20, this.h / 2 - m);
    let r = this.rng.next() * 4 * (hw + hh);
    if (r < 2 * hw) return { x: -hw + r, y: -hh };
    r -= 2 * hw;
    if (r < 2 * hh) return { x: hw, y: -hh + r };
    r -= 2 * hh;
    if (r < 2 * hw) return { x: hw - r, y: hh };
    r -= 2 * hw;
    return { x: -hw, y: hh - r };
  }

  private dropGem(x: number, y: number, kind: GemKind, value: number): void {
    const a = this.rng.range(0, Math.PI * 2);
    const sp = this.rng.range(40, 150);
    this.gems.push({ id: this.allocEntityId(), x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, kind, value, age: 0, pull: false, pullBy: -1, sp: 0 });
  }

  // 自爆虫引爆：对爆炸范围内的玩家造成伤害（被提前打死则不会走到这里）
  private detonate(e: Enemy): void {
    e.hp = 0;
    this.events.push({ type: 'blast', x: e.x, y: e.y, r: BOMBER.BLAST });
    const rr = BOMBER.BLAST + 17;
    for (const p of this.players) {
      if (p.downed || p.eliminated) continue;
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      if (dx * dx + dy * dy <= rr * rr) this.hurt(e.dmg, p.slot);
    }
    this.kill(e, 0);
  }

  private kill(e: Enemy, owner = 0): void {
    this.kills++;
    this.killScore += e.score;
    const p = this.players[owner];
    if (p) p.kills++;
    this.events.push({ type: 'death', x: e.x, y: e.y, kind: e.kind });

    switch (e.kind) {
      case 'mite':
      case 'shard':
        this.dropGem(e.x, e.y, 'gem', 1);
        break;
      case 'shell':
        this.dropGem(e.x, e.y, 'big', 4);
        if (this.rng.chance(0.09)) this.dropGem(e.x, e.y, 'heal', 0);
        break;
      case 'spitter':
        this.dropGem(e.x, e.y, 'big', 3);
        break;
      case 'splitter': {
        this.dropGem(e.x, e.y, 'gem', 1);
        this.dropGem(e.x, e.y, 'gem', 1);
        const a = this.rng.range(0, Math.PI * 2);
        const ox = Math.cos(a) * 16;
        const oy = Math.sin(a) * 16;
        this.spawnEnemy('shard', e.x + ox, e.y + oy, 0.6);
        this.spawnEnemy('shard', e.x - ox, e.y - oy, 0.6);
        break;
      }
      case 'charger':
        this.dropGem(e.x, e.y, 'big', 3);
        break;
      case 'bomber':
        this.dropGem(e.x, e.y, 'gem', 1);
        break;
      case 'elite':
        this.dropGem(e.x, e.y, 'heal', 0);
        for (let i = 0; i < 8; i++) this.dropGem(e.x, e.y, 'big', 3);
        break;
    }
  }

  private anyPending(): boolean {
    for (let i = 0; i < this.players.length; i++) {
      if (!this.players[i].eliminated && this.pendingBy[i] > 0) return true;
    }
    return false;
  }

  private rollChoicesForPending(): void {
    for (let i = 0; i < this.players.length; i++) {
      if (!this.players[i].eliminated && this.pendingBy[i] > 0) {
        this.choicesBy[i] = rollUpgrades(this, i);
      } else {
        this.choicesBy[i] = [];
      }
    }
  }

  private hasActivePlayer(): boolean {
    for (const p of this.players) if (!p.downed && !p.eliminated) return true;
    return false;
  }

  private enterDowned(p: PlayerState): void {
    p.downed = true;
    p.hp = 0;
    p.bleedOut = COOP.BLEED_OUT;
    p.reviveProgress = 0;
    p.moveX = 0;
    p.moveY = 0;
    p.shieldTimer = 0;
    this.events.push({ type: 'down', slot: p.slot, x: p.x, y: p.y });
    // 给队友一点救人空间
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 140) {
        e.kx += (dx / d) * 260;
        e.ky += (dy / d) * 260;
      }
    }
    if (!this.hasActivePlayer()) {
      for (const q of this.players) {
        q.eliminated = true;
        q.downed = false;
        q.bleedOut = 0;
      }
      this.finish(false);
    }
  }

  private updatePlayers(dt: number): void {
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.invuln = Math.max(0, p.invuln - dt);
      if (p.shieldTimer > 0) p.shieldTimer = Math.max(0, p.shieldTimer - dt);
      if (p.eliminated) continue;
      if (!p.downed && p.regen > 0) p.hp = Math.min(p.maxHp, p.hp + p.regen * dt);
      if (!p.downed && p.drain > 0 && p.hp > 1) p.hp = Math.max(1, p.hp - p.drain * dt);

      if (p.downed) {
        this.updateDowned(p, dt);
        if (this.phase !== 'playing') return;
        continue;
      }

      const len = Math.hypot(p.moveX, p.moveY);
      if (len > 0.01) {
        const k = len > 1 ? 1 / len : 1;
        const mx = p.moveX * k;
        const my = p.moveY * k;
        const sp = PLAYER_BASE.speed * p.speedMul;
        p.x += mx * sp * dt;
        p.y += my * sp * dt;
        if (p.aimT <= 0) p.aim = Math.atan2(my, mx);
      }
      const bx = this.w / 2 - 26;
      const by = this.h / 2 - 26;
      p.x = Math.max(-bx, Math.min(bx, p.x));
      p.y = Math.max(-by, Math.min(by, p.y));
      p.aimT = Math.max(0, p.aimT - dt);
    }
    // 决斗：幻影对手每帧跟随本人（位置 / 血量 / 朝向）
    if (this.duel) {
      for (const e of this.enemies) {
        if (e.ghost === undefined) continue;
        const q = this.players[e.ghost];
        if (!q) continue;
        e.x = q.x;
        e.y = q.y;
        e.hp = q.hp;
        e.maxHp = q.maxHp;
        e.ang = q.aim;
      }
    }
  }

  private updateDowned(p: PlayerState, dt: number): void {
    p.bleedOut = Math.max(0, p.bleedOut - dt);
    p.aimT = Math.max(0, p.aimT - dt);

    // 倒地可以慢速爬行靠近队友
    const len = Math.hypot(p.moveX, p.moveY);
    if (len > 0.01) {
      const k = len > 1 ? 1 / len : 1;
      const sp = PLAYER_BASE.speed * p.speedMul * COOP.CRAWL_MUL;
      p.x += p.moveX * k * sp * dt;
      p.y += p.moveY * k * sp * dt;
    }
    const bx = this.w / 2 - 26;
    const by = this.h / 2 - 26;
    p.x = Math.max(-bx, Math.min(bx, p.x));
    p.y = Math.max(-by, Math.min(by, p.y));

    let nearRescuer = false;
    for (const q of this.players) {
      if (q.slot === p.slot || q.downed || q.eliminated) continue;
      if (Math.hypot(q.x - p.x, q.y - p.y) <= COOP.RESCUE_RADIUS) {
        nearRescuer = true;
        break;
      }
    }
    if (nearRescuer) p.reviveProgress = Math.min(1, p.reviveProgress + dt / COOP.RESCUE_TIME);
    else p.reviveProgress = Math.max(0, p.reviveProgress - dt * 0.25);

    if (p.reviveProgress >= 1) {
      p.downed = false;
      p.hp = Math.max(1, Math.round(p.maxHp * COOP.REVIVE_HP_RATIO));
      p.invuln = 2.0;
      p.bleedOut = 0;
      p.reviveProgress = 0;
      this.events.push({ type: 'revive', x: p.x, y: p.y, slot: p.slot });
      return;
    }

    if (p.bleedOut <= 0) {
      p.downed = false;
      p.eliminated = true;
      p.hp = 0;
      p.reviveProgress = 0;
      this.pendingBy[p.slot] = 0;
      this.choicesBy[p.slot] = [];
      this.events.push({ type: 'eliminated', slot: p.slot });
      if (!this.hasActivePlayer()) this.finish(false);
    }
  }

  private nearestTarget(x: number, y: number): PlayerState {
    let best = this.players[0];
    let bestD = Infinity;
    for (const p of this.players) {
      if (p.downed || p.eliminated) continue;
      const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  // 局内随机事件的时间表：22 秒后开始，补给舱与危险区交替出现，间隔随机
  private planEvents(): { t: number; kind: 'pod' | 'hazard' }[] {
    const out: { t: number; kind: 'pod' | 'hazard' }[] = [];
    let t = 22 + this.rng.range(0, 6);
    let k = 0;
    while (t < this.duration - 8) {
      out.push({ t, kind: k % 2 === 0 ? 'pod' : 'hazard' });
      t += 15 + this.rng.range(0, 8);
      k++;
    }
    return out;
  }

  // 事件落点：在某名存活玩家周围随机一圈，并夹在场地内
  private eventPoint(minD: number, maxD: number, margin: number): { x: number; y: number } {
    const c = this.spawnAnchor();
    const a = this.rng.range(0, Math.PI * 2);
    const d = this.rng.range(minD, maxD);
    const bx = Math.max(0, this.w / 2 - margin);
    const by = Math.max(0, this.h / 2 - margin);
    return { x: Math.max(-bx, Math.min(bx, c.x + Math.cos(a) * d)), y: Math.max(-by, Math.min(by, c.y + Math.sin(a) * d)) };
  }

  private updateEvents(dt: number): void {
    while (this.eventQueue.length > 0 && this.t >= this.eventQueue[0].t) {
      const ev = this.eventQueue.shift()!;
      if (ev.kind === 'pod') this.spawnPod();
      else this.spawnHazard();
    }
    // 补给舱：站在旁边读条，读满即开启；离开会回退
    for (let i = this.pods.length - 1; i >= 0; i--) {
      const pod = this.pods[i];
      pod.life -= dt;
      let inside = false;
      for (const p of this.players) {
        if (p.downed || p.eliminated) continue;
        if (Math.hypot(p.x - pod.x, p.y - pod.y) <= EVENTS.POD_RADIUS) {
          inside = true;
          break;
        }
      }
      if (inside) pod.progress = Math.min(1, pod.progress + dt / EVENTS.POD_OPEN_TIME);
      else pod.progress = Math.max(0, pod.progress - dt * 0.6);
      if (pod.progress >= 1) {
        this.openPod(pod);
        this.pods.splice(i, 1);
        continue;
      }
      if (pod.life <= 0) {
        this.pods.splice(i, 1);
        this.alert('补给舱已失效');
      }
    }
    // 危险区：站在圈内持续掉血
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const hz = this.hazards[i];
      hz.life -= dt;
      hz.tick -= dt;
      if (hz.tick <= 0) {
        hz.tick += EVENTS.HAZARD_TICK;
        for (const p of this.players) {
          if (p.downed || p.eliminated) continue;
          if (Math.hypot(p.x - hz.x, p.y - hz.y) <= hz.r) this.hurt(EVENTS.HAZARD_DPS * EVENTS.HAZARD_TICK, p.slot);
        }
      }
      if (hz.life <= 0) this.hazards.splice(i, 1);
    }
  }

  private spawnPod(): void {
    const pt = this.eventPoint(EVENTS.POD_DIST_MIN, EVENTS.POD_DIST_MAX, 120);
    this.pods.push({ id: this.allocEntityId(), x: pt.x, y: pt.y, progress: 0, life: EVENTS.POD_LIFE });
    this.alert('补给舱空投！');
    // 空投会引来一圈敌人，开舱要抢时间
    const n = 6;
    const kind: EnemyKind = this.t < 50 ? 'mite' : 'shard';
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + this.rng.range(-0.2, 0.2);
      this.spawnEnemy(kind, pt.x + Math.cos(a) * 210, pt.y + Math.sin(a) * 210);
    }
  }

  private openPod(pod: Pod): void {
    this.events.push({ type: 'podopen', x: pod.x, y: pod.y });
    this.dropGem(pod.x, pod.y, 'heal', 0);
    for (let i = 0; i < 6; i++) this.dropGem(pod.x, pod.y, 'big', 3);
    this.alert('补给舱已开启');
  }

  private spawnHazard(): void {
    const pt = this.eventPoint(EVENTS.HAZARD_DIST_MIN, EVENTS.HAZARD_DIST_MAX, EVENTS.HAZARD_R + 40);
    this.hazards.push({
      id: this.allocEntityId(),
      x: pt.x,
      y: pt.y,
      r: EVENTS.HAZARD_R,
      life: EVENTS.HAZARD_LIFE,
      maxLife: EVENTS.HAZARD_LIFE,
      tick: 0.35,
    });
    this.alert('危险区出现');
  }

  private updateSpawn(dt: number): void {
    while (this.scriptIdx < SCRIPT.length && this.t >= SCRIPT[this.scriptIdx].at) {
      SCRIPT[this.scriptIdx].run(this);
      this.scriptIdx++;
    }
    if (this.endless) this.updateEndlessWaves();

    // 场上太挤就先缓一缓，别让劣势滚雪球
    // 决斗：每回合刷怪倍率略升
    const duelRamp = this.duel ? 1 + DUEL.SPAWN_RAMP * (this.round - 1) : 1;
    if (this.enemies.length < this.maxEnemies) this.spawnAcc += spawnRate(this.t) * this.spawnMul * duelRamp * dt;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      if (this.enemies.length >= this.maxEnemies) continue;
      const r = this.rng.next();
      const a = this.rng.range(0, Math.PI * 2);
      const t = this.t;
      let kind: EnemyKind = 'mite';
      if (t < 12) kind = 'mite';
      else if (t < 26) kind = r < 0.85 ? 'mite' : 'shell';
      else if (t < 42) kind = r < 0.6 ? 'mite' : r < 0.72 ? 'shell' : r < 0.84 ? 'spitter' : r < 0.92 ? 'bomber' : 'charger';
      else if (t < 62) kind = r < 0.5 ? 'mite' : r < 0.62 ? 'shell' : r < 0.74 ? 'spitter' : r < 0.85 ? 'splitter' : r < 0.93 ? 'bomber' : 'charger';
      else if (r < 0.9) kind = r < 0.44 ? 'mite' : r < 0.56 ? 'shell' : r < 0.68 ? 'spitter' : r < 0.8 ? 'splitter' : r < 0.88 ? 'bomber' : 'charger';
      else {
        this.spawnArc('shard', 3, a, 0.25, 0.95);
        continue;
      }
      if (kind === 'spitter' && this.countKind('spitter') >= 5) kind = 'mite';
      if (kind === 'bomber' && this.countKind('bomber') >= 6) kind = 'mite';
      if (kind === 'charger' && this.countKind('charger') >= 4) kind = 'mite';
      this.spawnAt(kind, a);
    }
  }

  // 无尽模式：90 秒后按固定节奏加波，避免刷怪曲线单一
  private updateEndlessWaves(): void {
    if (this.t >= this.nextSurge) {
      this.nextSurge += 15;
      this.wave++;
      const r = this.rng.next();
      if (r < 0.34) this.spawnRing('mite', 26, 0.9);
      else if (r < 0.62) this.spawnRing('shell', 10, 0.92);
      else if (r < 0.86) this.spawnArc('spitter', 7, this.rng.range(0, Math.PI * 2), 0.8);
      else this.spawnRing('shard', 18, 0.95);
      this.alert(`第 ${this.wave} 波`);
    }
    if (this.t >= this.nextElite) {
      this.nextElite += 30;
      this.spawnAt('elite', this.rng.range(0, Math.PI * 2));
      this.spawnArc('shell', 6, this.rng.range(0, Math.PI * 2), 1.2);
      this.alert('母体来袭');
    }
  }

  private countKind(kind: EnemyKind): number {
    let n = 0;
    for (const e of this.enemies) if (e.kind === kind && e.hp > 0) n++;
    return n;
  }

  private updateEnemies(dt: number): void {
    const es = this.enemies;
    for (const e of es) {
      if (e.hp <= 0) continue;
      if (e.ghost !== undefined) continue;
      e.flash = Math.max(0, e.flash - dt);
      e.atkCd = Math.max(0, e.atkCd - dt);
      e.bladeT = Math.max(0, e.bladeT - dt);
      e.shootCd -= dt;

      const p = this.nearestTarget(e.x, e.y);
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      const d = Math.hypot(dx, dy) || 1e-4;
      e.ang = Math.atan2(dy, dx);

      let slow = 1;
      if (this.playerCount === 1) {
        const auraR = this.auraRadius;
        slow = auraR > 0 && d < auraR + e.r ? 0.85 : 1;
      } else {
        for (const q of this.players) {
          const ar = this.auraRadiusFor(q.slot);
          if (ar <= 0) continue;
          const adx = q.x - e.x;
          const ady = q.y - e.y;
          if (adx * adx + ady * ady < (ar + e.r) * (ar + e.r)) {
            slow = 0.85;
            break;
          }
        }
      }
      const sp = e.speed * slow;
      let vx = 0;
      let vy = 0;

      if (e.kind === 'charger') {
        // 冲锋者：蓄力（方向已锁定，有预警）→ 直线冲刺 → 后摇
        if (e.state === 0) {
          e.timer = Math.max(0, e.timer - dt);
          if (d < CHARGER.RANGE && e.timer <= 0) {
            e.state = 1;
            e.timer = CHARGER.WINDUP;
            e.ang = Math.atan2(dy, dx);
          } else {
            vx = (dx / d) * sp;
            vy = (dy / d) * sp;
          }
        }
        if (e.state === 1) {
          e.timer -= dt;
          if (e.timer <= 0) {
            e.state = 2;
            e.timer = CHARGER.DASH;
          }
        }
        if (e.state === 2) {
          e.timer -= dt;
          vx = Math.cos(e.ang) * CHARGER.DASH_SPEED;
          vy = Math.sin(e.ang) * CHARGER.DASH_SPEED;
          if (e.timer <= 0) {
            e.state = 3;
            e.timer = CHARGER.REST;
          }
        } else if (e.state === 3) {
          e.timer -= dt;
          if (e.timer <= 0) {
            e.state = 0;
            e.timer = CHARGER.CD;
          }
        }
      } else if (e.kind === 'bomber') {
        // 自爆虫：贴近后点燃引线，倒计时结束爆炸；引线期间被打死就不会爆
        if (e.state === 0) {
          if (d < BOMBER.TRIGGER) {
            e.state = 1;
            e.timer = BOMBER.FUSE;
          } else {
            vx = (dx / d) * sp;
            vy = (dy / d) * sp;
          }
        } else {
          vx = (dx / d) * sp * 0.35;
          vy = (dy / d) * sp * 0.35;
          e.timer -= dt;
          if (e.timer <= 0) {
            this.detonate(e);
            continue;
          }
        }
      } else if (e.kind === 'spitter') {
        if (d > 310) {
          vx = (dx / d) * sp;
          vy = (dy / d) * sp;
        } else if (d < 210) {
          vx = (-dx / d) * sp * 0.9;
          vy = (-dy / d) * sp * 0.9;
        } else {
          vx = (-dy / d) * sp * 0.55;
          vy = (dx / d) * sp * 0.55;
        }
        if (e.shootCd <= 0 && d < 560) {
          e.shootCd = 2.7;
          const a = Math.atan2(dy, dx) + this.rng.range(-0.07, 0.07);
          this.ebullets.push({
            id: this.allocEntityId(),
            x: e.x + Math.cos(a) * e.r,
            y: e.y + Math.sin(a) * e.r,
            vx: Math.cos(a) * 160,
            vy: Math.sin(a) * 160,
            r: 7,
            dmg: e.dmg * 0.75,
            life: 5,
          });
        }
      } else if (e.kind === 'elite') {
        const enraged = e.state === 1;
        const esp = sp * (enraged ? ELITE_RAGE.SPEED : 1);
        vx = (dx / d) * esp;
        vy = (dy / d) * esp;
        if (!enraged && e.hp <= e.maxHp * ELITE_RAGE.HP_RATIO) {
          e.state = 1;
          e.timer = ELITE_RAGE.FIRST_DELAY;
          e.wob = 0;
          this.events.push({ type: 'enrage', x: e.x, y: e.y });
          this.alert('母体狂暴！');
        }
        if (e.shootCd <= 0 && d < 820) {
          e.shootCd = enraged ? 2.2 : 2.8;
          const base = Math.atan2(dy, dx);
          const offsets = enraged ? [-2, -1, 0, 1, 2] : [-1, 0, 1];
          const gap = enraged ? 0.21 : 0.26;
          for (const i of offsets) {
            const a = base + i * gap;
            this.ebullets.push({
              id: this.allocEntityId(),
              x: e.x + Math.cos(a) * e.r,
              y: e.y + Math.sin(a) * e.r,
              vx: Math.cos(a) * (enraged ? 195 : 170),
              vy: Math.sin(a) * (enraged ? 195 : 170),
              r: 10,
              dmg: e.dmg * 0.55,
              life: 5,
            });
          }
        }
        // 二阶段交替释放：环形弹幕 ↔ 召唤小虫
        if (enraged) {
          e.timer -= dt;
          if (e.timer <= 0) {
            if (e.wob < 1) {
              e.wob = 1;
              e.timer = ELITE_RAGE.SUMMON_CD;
              const a0 = this.rng.range(0, Math.PI * 2);
              for (let i = 0; i < ELITE_RAGE.RING_N; i++) {
                const a = a0 + (i / ELITE_RAGE.RING_N) * Math.PI * 2;
                this.ebullets.push({
                  id: this.allocEntityId(),
                  x: e.x + Math.cos(a) * e.r,
                  y: e.y + Math.sin(a) * e.r,
                  vx: Math.cos(a) * ELITE_RAGE.RING_SPEED,
                  vy: Math.sin(a) * ELITE_RAGE.RING_SPEED,
                  r: 9,
                  dmg: e.dmg * 0.45,
                  life: 4,
                });
              }
            } else {
              e.wob = 0;
              e.timer = ELITE_RAGE.RING_CD;
              const a0 = this.rng.range(0, Math.PI * 2);
              for (let i = 0; i < ELITE_RAGE.SUMMON_N; i++) {
                const a = a0 + (i / ELITE_RAGE.SUMMON_N) * Math.PI * 2;
                this.spawnEnemy('mite', e.x + Math.cos(a) * (e.r + 34), e.y + Math.sin(a) * (e.r + 34));
              }
            }
          }
        }
      } else {
        vx = (dx / d) * sp;
        vy = (dy / d) * sp;
      }

      const decay = Math.exp(-9 * dt);
      e.kx *= decay;
      e.ky *= decay;
      e.x += (vx + e.kx) * dt;
      e.y += (vy + e.ky) * dt;

      if (this.playerCount === 1) {
        if (d < e.r + p.r && e.atkCd <= 0) {
          e.atkCd = 1;
          this.hurt(e.dmg, p.slot);
        }
      } else if (e.atkCd <= 0) {
        // 双人时碰撞到任何站立玩家都会造成伤害（以最近目标为准保持一致性）
        for (const q of this.players) {
          if (q.downed || q.eliminated) continue;
          const qdx = q.x - e.x;
          const qdy = q.y - e.y;
          const rr = e.r + q.r;
          if (qdx * qdx + qdy * qdy < rr * rr) {
            e.atkCd = 1;
            this.hurt(e.dmg, q.slot);
            break;
          }
        }
      }
    }

    for (let i = 0; i < es.length; i++) {
      const a = es[i];
      if (a.hp <= 0) continue;
      if (a.ghost !== undefined) continue;
      for (let j = i + 1; j < es.length; j++) {
        const b = es[j];
        if (b.hp <= 0) continue;
        if (b.ghost !== undefined) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const min = a.r + b.r - 2;
        if (dx > min || dx < -min || dy > min || dy < -min) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const push = (min - d) * 0.5;
        const nx = dx / d;
        const ny = dy / d;
        const aFixed = a.kind === 'elite';
        const bFixed = b.kind === 'elite';
        if (!aFixed && !bFixed) {
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        } else if (!aFixed) {
          a.x -= nx * push * 2;
          a.y -= ny * push * 2;
        } else if (!bFixed) {
          b.x += nx * push * 2;
          b.y += ny * push * 2;
        }
      }
    }
  }

  private updateBullets(dt: number): void {
    // 逐帧轮换两边子弹的结算顺序：固定顺序会让某一边总是“后发先至”，造成先后手偏置
    const n = this.players.length;
    const flip = this.tick & 1;
    for (let k = 0; k < n; k++) {
      this.updateBulletsOf(flip ? n - 1 - k : k, dt);
    }
  }

  private updateBulletsOf(owner: number, dt: number): void {
    const es = this.enemies;
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      if (b.owner !== owner) continue;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;

      let dead = b.life <= 0;
      if (!dead) {
        for (let j = 0; j < es.length; j++) {
          const e = es[j];
          if (e.hp <= 0) continue;
          const dx = e.x - b.x;
          const dy = e.y - b.y;
          const rr = b.r + e.r;
          if (dx > rr || dx < -rr || dy > rr || dy < -rr) continue;
          if (dx * dx + dy * dy > rr * rr) continue;
          if (b.hits.indexOf(e.id) >= 0) continue;
          b.hits.push(e.id);
          const inv = 1 / (Math.hypot(b.vx, b.vy) || 1);
          this.hit(e, b.dmg, b.boom ? 'nova' : 'pulse', b.vx * inv, b.vy * inv, 90, b.owner);
          if (b.boom) {
            const r = b.boom;
            for (const q of es) {
              if (q.hp <= 0 || q === e) continue;
              const qx = q.x - b.x;
              const qy = q.y - b.y;
              const rr = r + q.r;
              if (qx * qx + qy * qy > rr * rr) continue;
              this.hit(q, b.dmg * 0.65, 'nova', qx, qy, 120, b.owner);
            }
            this.events.push({ type: 'boom', x: b.x, y: b.y, r });
            if (b.pierce-- <= 0) {
              dead = true;
              break;
            }
          }
          if (b.pierce-- <= 0) {
            dead = true;
            break;
          }
        }
      }
      if (dead) this.bullets.splice(i, 1);
    }
  }

  private updateEBullets(dt: number): void {
    for (let i = this.ebullets.length - 1; i >= 0; i--) {
      const b = this.ebullets[i];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      let hitSomeone = false;
      for (const p of this.players) {
        if (p.downed || p.eliminated) continue;
        const dx = p.x - b.x;
        const dy = p.y - b.y;
        const rr = b.r + p.r;
        if (dx * dx + dy * dy < rr * rr) {
          this.hurt(b.dmg, p.slot);
          hitSomeone = true;
          break;
        }
      }
      if (hitSomeone || b.life <= 0) this.ebullets.splice(i, 1);
    }
  }

  private updateGems(dt: number): void {
    for (let i = this.gems.length - 1; i >= 0; i--) {
      const g = this.gems[i];
      g.age += dt;

      let target: PlayerState | null = null;
      if (this.playerCount === 1) {
        target = this.players[0];
      } else {
        if (g.pull && g.pullBy >= 0) {
          const locked = this.players[g.pullBy];
          if (locked && !locked.downed && !locked.eliminated) target = locked;
        }
        if (!target) {
          target = this.nearestGemCollector(g);
          if (target) {
            g.pull = true;
            g.pullBy = target.slot;
          }
        }
      }

      const pickupR = target ? PLAYER_BASE.pickup * target.pickupMul : 0;
      const dx = target ? target.x - g.x : 0;
      const dy = target ? target.y - g.y : 0;
      const d = target ? Math.hypot(dx, dy) || 1e-4 : Infinity;

      if (this.playerCount === 1 && target && !g.pull && d < pickupR) g.pull = true;

      if (target && g.pull) {
        g.sp = Math.min(1100, g.sp + 2400 * dt);
        g.x += (dx / d) * g.sp * dt;
        g.y += (dy / d) * g.sp * dt;
      } else {
        g.x += g.vx * dt;
        g.y += g.vy * dt;
        const f = Math.exp(-5 * dt);
        g.vx *= f;
        g.vy *= f;
      }

      if (target && d < 26) {
        if (g.kind === 'heal') {
          if (target.hp >= target.maxHp) continue;
          target.hp = Math.min(target.maxHp, target.hp + 28);
          this.events.push({ type: 'pickup', x: g.x, y: g.y, kind: 'heal', value: 28, slot: target.slot });
        } else {
          this.addXp(g.value, target.slot);
          this.events.push({ type: 'pickup', x: g.x, y: g.y, kind: g.kind, value: g.value, slot: target.slot });
        }
        this.gems.splice(i, 1);
      }
    }
  }

  private nearestGemCollector(g: Gem): PlayerState | null {
    let best: PlayerState | null = null;
    let bestD = Infinity;
    for (const p of this.players) {
      if (p.downed || p.eliminated) continue;
      const pickupR = PLAYER_BASE.pickup * p.pickupMul;
      const dx = p.x - g.x;
      const dy = p.y - g.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < pickupR * pickupR && d2 < bestD) {
        bestD = d2;
        best = p;
      }
    }
    return best;
  }
}

interface ScriptItem {
  at: number;
  run: (s: Sim) => void;
}

const SCRIPT: ScriptItem[] = [
  { at: 0.4, run: s => s.spawnArc('mite', 4, s.rng.range(0, Math.PI * 2), 0.5) },
  {
    at: 20,
    run: s => {
      s.spawnArc('mite', 12, s.rng.range(0, Math.PI * 2), 0.4);
      s.spawnArc('shell', 3, s.rng.range(0, Math.PI * 2), 1.4);
      s.spawnArc('bomber', 3, s.rng.range(0, Math.PI * 2), 0.8);
    },
  },
  {
    at: 40,
    run: s => {
      s.spawnAt('elite', s.rng.range(0, Math.PI * 2));
      s.spawnArc('shell', 4, s.rng.range(0, Math.PI * 2), 1.2);
      s.spawnArc('charger', 2, s.rng.range(0, Math.PI * 2), 1.0);
      s.alert('母体出现');
    },
  },
  {
    at: 56,
    run: s => {
      s.spawnRing('mite', 22, 0.86);
      s.spawnArc('charger', 4, s.rng.range(0, Math.PI * 2), 1.6);
      s.alert('它们围上来了');
    },
  },
  {
    at: 70,
    run: s => {
      s.spawnAt('elite', s.rng.range(0, Math.PI * 2));
      s.spawnArc('spitter', 4, s.rng.range(0, Math.PI * 2), 0.9);
      s.spawnArc('bomber', 4, s.rng.range(0, Math.PI * 2), 1.2);
      s.alert('第二只母体');
    },
  },
  {
    at: 84,
    run: s => {
      s.spawnArc('mite', 18, s.rng.range(0, Math.PI * 2), 0.7);
      s.spawnArc('shard', 10, s.rng.range(0, Math.PI * 2), 0.5);
      s.alert('最后 10 秒');
    },
  },
];
