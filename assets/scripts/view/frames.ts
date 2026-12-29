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