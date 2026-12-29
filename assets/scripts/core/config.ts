export const DURATION = 90;
export const MAX_ENEMIES = 120;
export const REROLLS = 2;
// 技能槽上限：武器 + 被动合计；满级武器融合后释放两个槽位、只占一个
export const MAX_SLOTS = 10;
// 无尽模式：不设胜利条件，60 分钟后强制结算（防止极端情况无限跑）
export const ENDLESS_CAP = 3600;
export const ENDLESS_SPAWN_R = 780;
// 单人/无尽的地图尺寸：比 720×1280 的视口更大，镜头跟随玩家
export const SOLO_MAP = { W: 1440, H: 2560 } as const;

export type Mode = 'solo' | 'coop' | 'endless' | 'duel';

// 双人联机合作规则：统一逻辑场地、倒地流血倒计时与近身救援
// 场地与单人大地图同尺寸，两端各自镜头跟随，队友出屏时用屏幕边缘箭头指路
export const COOP = {
  ARENA_W: SOLO_MAP.W,
  ARENA_H: SOLO_MAP.H,
  BLEED_OUT: 20,
  RESCUE_RADIUS: 86,
  RESCUE_TIME: 2.4,
  REVIVE_HP_RATIO: 0.45,
  CRAWL_MUL: 0.38,
  SPAWN_MARGIN: 120,
  // 双人火力翻倍、场地更大：敌人上限与刷怪密度同步上调，避免两边都空场
  MAX_ENEMIES: 170,
  SPAWN_MUL: 1.9,
} as const;

export type WeaponId = 'pulse' | 'blade' | 'aura' | 'missile' | 'bolt' | 'nova' | 'vortex' | 'storm';
export type PassiveId = 'overclock' | 'warhead' | 'thruster' | 'magnet' | 'plating' | 'nanite' | 'battery' | 'crit' | 'phase';
export type BonusId = 'patch' | 'tune' | 'cool';
export type DealId = 'overload' | 'glass' | 'berserk' | 'greed';
export type Rarity = 'common' | 'rare' | 'epic';
export type EnemyKind = 'mite' | 'shard' | 'shell' | 'spitter' | 'splitter' | 'charger' | 'bomber' | 'elite' | 'duelist';
export type GemKind = 'gem' | 'big' | 'heal';

export const PLAYER_BASE = {
  hp: 100,
  speed: 255,
  r: 17,
  pickup: 105,
  crit: 0.05,
  critMul: 2,
};

// phase 护盾每级冷却，0 级不生效
export const SHIELD_CD = [99, 16, 13, 10];

export function xpForLevel(level: number): number {
  const n = level - 1;
  return Math.round(5 + 4 * n + 0.55 * n * n);
}

export interface WeaponLevel {
  dmg: number;
  cd: number;
  count?: number;
  radius?: number;
  pierce?: number;
  spin?: number;
  jumps?: number;
  note: string;
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  icon: string;
  rarity: Rarity;
  max: number;
  desc: string;
  levels: WeaponLevel[];
}

export const WEAPON_ORDER: WeaponId[] = ['pulse', 'blade', 'aura', 'missile', 'bolt'];

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pulse: {
    id: 'pulse',
    name: '脉冲枪',
    icon: 'ic_pulse',
    rarity: 'common',
    max: 5,
    desc: '自动锁定最近的敌人开火',
    levels: [
      { dmg: 17, cd: 0.3, count: 1, pierce: 0, note: '基础武器' },
      { dmg: 24, cd: 0.3, count: 1, pierce: 0, note: '伤害 17 → 24' },
      { dmg: 24, cd: 0.24, count: 1, pierce: 0, note: '射击间隔 0.30s → 0.24s' },
      { dmg: 28, cd: 0.24, count: 2, pierce: 0, note: '双发齐射' },
      { dmg: 30, cd: 0.2, count: 2, pierce: 1, note: '伤害提升，子弹穿透 1 个敌人' },
    ],
  },
  blade: {
    id: 'blade',
    name: '回旋刃',
    icon: 'ic_blade',
    rarity: 'rare',
    max: 5,
    desc: '飞刃环绕身体，持续切割',
    levels: [
      { dmg: 14, cd: 0, count: 1, radius: 88, spin: 3.4, note: '飞刃环绕身体，持续切割' },
      { dmg: 18, cd: 0, count: 2, radius: 92, spin: 3.6, note: '飞刃 +1，伤害 14 → 18' },
      { dmg: 18, cd: 0, count: 2, radius: 100, spin: 4.0, note: '轨道扩大，转速提升' },
      { dmg: 24, cd: 0, count: 3, radius: 108, spin: 4.2, note: '飞刃 +1，伤害 18 → 24' },
      { dmg: 32, cd: 0, count: 4, radius: 116, spin: 4.6, note: '飞刃 +1，伤害 24 → 32' },
    ],
  },
  aura: {
    id: 'aura',
    name: '湮灭力场',
    icon: 'ic_aura',
    rarity: 'epic',
    max: 5,
    desc: '力场持续灼烧并减速范围内的敌人',
    levels: [
      { dmg: 9, cd: 0.5, radius: 106, note: '力场持续灼烧并减速范围内的敌人' },
      { dmg: 12, cd: 0.5, radius: 118, note: '范围扩大，伤害 9 → 12' },
      { dmg: 15, cd: 0.5, radius: 132, note: '范围扩大，伤害 12 → 15' },
      { dmg: 19, cd: 0.5, radius: 146, note: '范围扩大，伤害 15 → 19' },
      { dmg: 24, cd: 0.5, radius: 162, note: '范围扩大，伤害 19 → 24' },
    ],
  },
  missile: {
    id: 'missile',
    name: '追踪导弹',
    icon: 'ic_missile',
    rarity: 'rare',
    max: 5,
    desc: '追踪目标，命中后爆炸',
    levels: [
      { dmg: 38, cd: 1.6, count: 1, radius: 60, note: '追踪目标，命中后爆炸' },
      { dmg: 54, cd: 1.6, count: 1, radius: 64, note: '伤害 38 → 54' },
      { dmg: 54, cd: 1.4, count: 2, radius: 64, note: '导弹 +1，装填加快' },
      { dmg: 72, cd: 1.4, count: 2, radius: 74, note: '爆炸范围扩大，伤害 54 → 72' },
      { dmg: 88, cd: 1.2, count: 3, radius: 82, note: '导弹 +1，伤害 72 → 88' },
    ],
  },
  bolt: {
    id: 'bolt',
    name: '链式闪电',
    icon: 'ic_bolt',
    rarity: 'epic',
    max: 5,
    desc: '闪电在敌人之间弹跳',
    levels: [
      { dmg: 30, cd: 1.3, jumps: 2, note: '闪电在敌人之间弹跳' },
      { dmg: 44, cd: 1.3, jumps: 2, note: '伤害 30 → 44' },
      { dmg: 44, cd: 1.15, jumps: 3, note: '弹跳 +1，间隔缩短' },
      { dmg: 60, cd: 1.15, jumps: 4, note: '弹跳 +1，伤害 44 → 60' },
      { dmg: 76, cd: 1.0, jumps: 5, note: '弹跳 +1，伤害 60 → 76' },
    ],
  },
  nova: {
    id: 'nova',
    name: '崩解脉冲',
    icon: 'ic_nova',
    rarity: 'epic',
    max: 3,
    desc: '脉冲枪与追踪导弹融合：命中即爆炸',
    levels: [
      { dmg: 34, cd: 0.42, count: 2, pierce: 1, radius: 56, note: '脉冲弹命中后爆炸' },
      { dmg: 46, cd: 0.36, count: 2, pierce: 2, radius: 66, note: '伤害 34 → 46，穿透 +1' },
      { dmg: 58, cd: 0.3, count: 3, pierce: 2, radius: 78, note: '三连发，爆炸范围扩大' },
    ],
  },
  vortex: {
    id: 'vortex',
    name: '湮灭漩涡',
    icon: 'ic_vortex',
    rarity: 'epic',
    max: 3,
    desc: '回旋刃与力场融合：牵引并持续切割',
    levels: [
      { dmg: 16, cd: 0.4, count: 2, radius: 150, spin: 4.2, note: '力场牵引敌人，飞刃环绕切割' },
      { dmg: 22, cd: 0.35, count: 3, radius: 172, spin: 4.6, note: '范围扩大，飞刃 +1' },
      { dmg: 30, cd: 0.3, count: 4, radius: 196, spin: 5.0, note: '伤害与范围再提升' },
    ],
  },
  storm: {
    id: 'storm',
    name: '雷霆风暴',
    icon: 'ic_storm',
    rarity: 'epic',
    max: 3,
    desc: '链式闪电与脉冲融合：高频多段连锁',
    levels: [
      { dmg: 42, cd: 1.0, jumps: 4, note: '闪电弹跳 4 次' },
      { dmg: 58, cd: 0.85, jumps: 6, note: '伤害 42 → 58，弹跳 +2' },
      { dmg: 76, cd: 0.7, jumps: 8, note: '弹跳 +2，间隔缩短' },
    ],
  },
};

// ---- 融合武器（两个满级组件合成，占 1 个槽位） ----
export const FUSED_WEAPONS: WeaponId[] = ['nova', 'vortex', 'storm'];

export interface FusionDef {
  a: WeaponId;
  b: WeaponId;
  out: WeaponId;
  text: string;
}

export const FUSIONS: FusionDef[] = [
  { a: 'pulse', b: 'missile', out: 'nova', text: '脉冲枪 + 追踪导弹 → 崩解脉冲' },
  { a: 'blade', b: 'aura', out: 'vortex', text: '回旋刃 + 湮灭力场 → 湮灭漩涡' },
  { a: 'bolt', b: 'pulse', out: 'storm', text: '链式闪电 + 脉冲枪 → 雷霆风暴' },
];

export interface PassiveDef {
  id: PassiveId;
  name: string;
  icon: string;
  rarity: Rarity;
  max: number;
  desc: string;
}

export const PASSIVE_ORDER: PassiveId[] = ['warhead', 'overclock', 'thruster', 'magnet', 'plating', 'nanite', 'battery', 'crit', 'phase'];

// 卡面用的短描述（不带数值）；具体数值统一走 passiveText/升级卡 delta，避免"升了级数字还是旧值"
export const PASSIVE_FLAVOR: Record<PassiveId, string> = {
  warhead: '所有武器伤害提升',
  overclock: '开火更快',
  thruster: '移动更快',
  magnet: '拾取范围更大',
  plating: '更厚的装甲，受击更少',
  nanite: '持续回复生命',
  battery: '获得更多经验',
  crit: '暴击率与暴击伤害提升',
  phase: '周期性抵挡一次伤害',
};

export const PASSIVES: Record<PassiveId, PassiveDef> = {
  warhead: { id: 'warhead', name: '高能弹头', icon: 'ic_warhead', rarity: 'common', max: 5, desc: '全部伤害 +14%' },
  overclock: { id: 'overclock', name: '超频芯片', icon: 'ic_overclock', rarity: 'common', max: 5, desc: '攻击频率 +12%' },
  thruster: { id: 'thruster', name: '推进器', icon: 'ic_thruster', rarity: 'common', max: 5, desc: '移动速度 +8%' },
  magnet: { id: 'magnet', name: '磁力线圈', icon: 'ic_magnet', rarity: 'common', max: 4, desc: '拾取范围 +28%' },
  plating: { id: 'plating', name: '复合装甲', icon: 'ic_plating', rarity: 'rare', max: 5, desc: '生命上限 +20，每次受击 -1 伤害' },
  nanite: { id: 'nanite', name: '纳米修复', icon: 'ic_nanite', rarity: 'rare', max: 4, desc: '每秒回复 0.7 生命' },
  battery: { id: 'battery', name: '能量电池', icon: 'ic_battery', rarity: 'rare', max: 4, desc: '经验获取 +15%' },
  crit: { id: 'crit', name: '瞄准芯片', icon: 'ic_crit', rarity: 'rare', max: 5, desc: '暴击率 +7%，暴击伤害 +15%' },
  phase: { id: 'phase', name: '相位护盾', icon: 'ic_phase', rarity: 'epic', max: 3, desc: '抵挡一次伤害，冷却 16 / 13 / 10 秒' },
};

export const BONUSES: { id: BonusId; name: string; icon: string; rarity: Rarity; desc: string }[] = [
  { id: 'patch', name: '应急修复', icon: 'ic_patch', rarity: 'common', desc: '立刻回复 30% 生命' },
  { id: 'tune', name: '临时调校', icon: 'ic_tune', rarity: 'common', desc: '伤害 +5%' },
  { id: 'cool', name: '临时调校', icon: 'ic_overclock', rarity: 'common', desc: '攻击频率 +5%' },
];

// ---- 取舍卡：拿一个明显的好处，同时吃一个真实的代价（不占技能槽，每张每局只能拿一次） ----
export interface DealDef {
  id: DealId;
  name: string;
  icon: string;
  text: string;
  cost: string;
  rarity: Rarity;
}

export const DEAL_ORDER: DealId[] = ['overload', 'glass', 'berserk', 'greed'];

export const DEALS: Record<DealId, DealDef> = {
  overload: { id: 'overload', name: '过载协议', icon: 'ic_overclock', rarity: 'epic', text: '全部伤害 +30%', cost: '生命上限 -15' },
  glass: { id: 'glass', name: '玻璃大炮', icon: 'ic_crit', rarity: 'epic', text: '暴击率 +18%', cost: '受到的伤害 +20%' },
  berserk: { id: 'berserk', name: '狂战回路', icon: 'ic_bolt', rarity: 'epic', text: '攻击频率 +25%', cost: '每秒流失 0.6 生命' },
  greed: { id: 'greed', name: '贪婪磁芯', icon: 'ic_magnet', rarity: 'epic', text: '拾取范围 +60%', cost: '移动速度 -10%' },
};

// 冲锋者：蓄力（有方向预警）→ 直线冲刺 → 后摇
export const CHARGER = {
  RANGE: 360,
  WINDUP: 0.72,
  DASH: 0.46,
  DASH_SPEED: 620,
  REST: 0.95,
  CD: 2.4,
} as const;

// 自爆虫：靠近后点燃引线，倒计时结束爆炸；引线期间被打死则不会爆
export const BOMBER = {
  TRIGGER: 104,
  FUSE: 0.62,
  BLAST: 112,
  KNOCK: 260,
} as const;

// 母体二阶段（血量 ≤ 50%）：加速、环形弹幕、召唤小虫
export const ELITE_RAGE = {
  HP_RATIO: 0.5,
  SPEED: 1.35,
  FIRST_DELAY: 1.1,
  RING_CD: 3.8,
  RING_N: 12,
  RING_SPEED: 190,
  SUMMON_CD: 7.5,
  SUMMON_N: 3,
} as const;

// ---- 1v1 决斗：单屏竞技场、三局两胜、每回合重置装备 ----
export const DUEL = {
  W: 720,
  H: 1280,
  DURATION: 45,        // 每回合秒数
  WINS: 2,             // 先赢 2 回合
  BREAK: 3.2,          // 回合之间休息
  START_INVULN: 1.2,   // 开局保护
  HIT_INVULN: 0.28,    // 受击无敌时间（比 PvE 短，否则对射打不出伤害）
  SPAWN_X: 230,        // 出生点左右间距
  LEVEL_HEAL: 8,       // 升级回血
  HP_MUL: 1.0,         // 决斗血量倍率（调高 = 回合更久、更少被秒）
  MAX_ENEMIES: 30,     // 野怪上限
  SPAWN_MUL: 0.85,     // 野怪刷新倍率
  SPAWN_RAMP: 0.18,    // 每回合刷怪 +18%
  EDGE_MARGIN: 26,     // 野怪从场地边缘出生时的内缩
} as const;

// 开局随机补给池：每回合每人随机拿到其中一件（1 级），保证每回合开局不同
export const DUEL_OPENING_WEAPONS: WeaponId[] = ['blade', 'aura', 'missile', 'bolt'];
export const DUEL_OPENING_PASSIVES: PassiveId[] = ['warhead', 'overclock', 'thruster', 'plating', 'crit', 'phase'];

// 局内随机事件：补给舱（站在旁边读条开启）与危险区（站在里面持续掉血）
export const EVENTS = {
  POD_LIFE: 15,
  POD_RADIUS: 66,
  POD_OPEN_TIME: 1.15,
  POD_DIST_MIN: 150,
  POD_DIST_MAX: 280,
  HAZARD_R: 150,
  HAZARD_LIFE: 7.5,
  HAZARD_DPS: 9,
  HAZARD_TICK: 0.5,
  HAZARD_DIST_MIN: 130,
  HAZARD_DIST_MAX: 300,
} as const;

// 被动的累计效果文案：升级卡与装备槽都要能看到"这一级到底加了多少"，
// 只写一句固定描述会出现"升到 Lv.3 数值还是 +14%"的错觉。
export function passiveText(id: PassiveId, lv: number): string {
  const n = Math.max(0, Math.round(lv));
  switch (id) {
    case 'warhead':
      return `全部伤害 +${14 * n}%`;
    case 'overclock':
      return `攻击频率 +${12 * n}%`;
    case 'thruster':
      return `移动速度 +${8 * n}%`;
    case 'magnet':
      return `拾取范围 +${28 * n}%`;
    case 'plating':
      return `生命上限 +${20 * n}，每次受击 -${n} 伤害`;
    case 'nanite':
      return `每秒回复 ${(0.7 * n).toFixed(1)} 生命`;
    case 'battery':
      return `经验获取 +${15 * n}%`;
    case 'crit':
      return `暴击率 +${7 * n}%，暴击伤害 +${15 * n}%`;
    case 'phase':
      return `抵挡一次伤害，冷却 ${SHIELD_CD[Math.min(SHIELD_CD.length - 1, Math.max(1, n))]} 秒`;
  }
  return '';
}

export interface EnemyDef {
  hp: number;
  speed: number;
  r: number;
  dmg: number;
  xp: number;
  score: number;
  sprite: string;
  size: number;
  knock: number;
}

export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  mite: { hp: 13, speed: 92, r: 15, dmg: 7, xp: 1, score: 10, sprite: 'mite', size: 52, knock: 1 },
  shard: { hp: 8, speed: 135, r: 11, dmg: 5, xp: 1, score: 5, sprite: 'shard', size: 32, knock: 1 },
  shell: { hp: 60, speed: 52, r: 26, dmg: 12, xp: 4, score: 25, sprite: 'shell', size: 72, knock: 0.45 },
  spitter: { hp: 34, speed: 74, r: 19, dmg: 10, xp: 3, score: 30, sprite: 'spitter', size: 54, knock: 0.8 },
  splitter: { hp: 50, speed: 70, r: 22, dmg: 9, xp: 3, score: 30, sprite: 'splitter', size: 62, knock: 0.8 },
  charger: { hp: 44, speed: 60, r: 20, dmg: 13, xp: 3, score: 35, sprite: 'charger', size: 64, knock: 0.7 },
  bomber: { hp: 26, speed: 88, r: 17, dmg: 14, xp: 2, score: 25, sprite: 'bomber', size: 54, knock: 1 },
  elite: { hp: 560, speed: 44, r: 40, dmg: 18, xp: 0, score: 300, sprite: 'elite', size: 118, knock: 0.12 },
  // 1v1 决斗的「幻影对手」：不进 AI、不渲染、不进快照，只作为武器可锁定的目标
  duelist: { hp: 100, speed: 0, r: 18, dmg: 0, xp: 0, score: 0, sprite: 'player', size: 56, knock: 0 },
};

export function hpScale(t: number): number {
  return 1 + 1.0 * Math.pow(t / DURATION, 1.6);
}

export function dmgScale(t: number): number {
  return 1 + 0.4 * (t / DURATION);
}

export function speedScale(t: number): number {
  return 1 + 0.15 * (t / DURATION);
}

export function spawnRate(t: number): number {
  return 1.28 + 0.057 * t;
}