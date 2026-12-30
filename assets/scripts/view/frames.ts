import { resources, SpriteFrame } from 'cc';
import { WEAPONS, PASSIVES, BONUSES } from '../core/index';

const ENTITY_KEYS = [
  'player', 'mite', 'shard', 'shell', 'spitter', 'splitter', 'charger', 'bomber', 'elite',
  'pulse', 'missile', 'ebullet', 'blade', 'gem', 'gem_big', 'heart',
  'aura', 'shock', 'bg_tile',
  'glow', 'shadow', 'trail', 'spark', 'muzzle',
];

const ICON_KEYS = Array.from(new Set([
  ...Object.values(WEAPONS).map((w) => w.icon),
  ...Object.values(PASSIVES).map((p) => p.icon),
  ...BONUSES.map((b) => b.icon),
]));

export const SPRITE_KEYS = [...ENTITY_KEYS, ...ICON_KEYS];

export type Frames = Record<string, SpriteFrame>;

export function loadSprites(onDone: (frames: Frames) => void): void {
  const frames: Frames = {};
  let left = SPRITE_KEYS.length;
  for (const key of SPRITE_KEYS) {
    resources.load('sprites/' + key + '/spriteFrame', SpriteFrame, (err, sf) => {
      if (!err && sf) frames[key] = sf;
      left--;
      if (left === 0) onDone(frames);
    });
  }
}

export const BRAND_KEYS = ['emblem', 'title', 'ic_solo', 'ic_endless', 'ic_duel', 'ic_coop'] as const;
export type BrandKey = (typeof BRAND_KEYS)[number];
export type BrandFrames = Partial<Record<BrandKey, SpriteFrame>>;

let brandCache: BrandFrames | null = null;
let brandLoading = false;
const brandWaiters: ((b: BrandFrames) => void)[] = [];

// 品牌资产独立加载并全局缓存：菜单先显示，品牌贴图返回后自动挂上
export function loadBrandFrames(onDone: (b: BrandFrames) => void): void {
  if (brandCache) {
    onDone(brandCache);
    return;
  }
  brandWaiters.push(onDone);
  if (brandLoading) return;
  brandLoading = true;
  const out: BrandFrames = {};
  let left = BRAND_KEYS.length;
  for (const key of BRAND_KEYS) {
    resources.load('brand/' + key + '/spriteFrame', SpriteFrame, (err, sf) => {
      if (!err && sf) out[key] = sf;
      left--;
      if (left === 0) {
        brandCache = out;
        const list = brandWaiters.splice(0);
        for (const cb of list) cb(out);
      }
    });
  }
}