import { Sim } from '../assets/scripts/core/index';
import type { RunSummary } from '../assets/scripts/core/index';

const DT = 1 / 60;

const PRIORITY = [
  'aura', 'pulse', 'blade', 'bolt', 'missile',
  'warhead', 'overclock', 'phase', 'crit', 'plating',
  'battery', 'nanite', 'magnet', 'thruster',
  'patch', 'tune', 'cool',
];

export function botPickUpgrade(sim: Sim): number {
  let best = 0;
  let bestRank = 999;
  sim.choices.forEach((c, i) => {
    const rank = PRIORITY.indexOf(c.id);
    if (rank >= 0 && rank < bestRank) {
      bestRank = rank;
      best = i;
    }
  });
  return best;
}

export function botSteer(sim: Sim): void {
  const p = sim.player;
  let fx = 0;
  let fy = 0;

  for (const e of sim.enemies) {
    if (e.hp <= 0) continue;
    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    const range = e.kind === 'elite' ? 330 : 210;
    if (d < range) {
      const w = Math.pow(1 - d / range, 1.5) * (e.kind === 'elite' ? 3.5 : 1);
      fx += (dx / d) * w;
      fy += (dy / d) * w;
    }
  }

  for (const b of sim.ebullets) {
    const rx = p.x - b.x;
    const ry = p.y - b.y;
    const sp = Math.hypot(b.vx, b.vy) || 1;
    const vx = b.vx / sp;
    const vy = b.vy / sp;
    const along = rx * vx + ry * vy;
    const perp = rx * -vy + ry * vx;
    if (along > -20 && along < 280 && Math.abs(perp) < 60) {
      const w = (1 - Math.max(0, along) / 280) * 5.5;
      const side = perp >= 0 ? 1 : -1;
      fx += -vy * side * w;
      fy += vx * side * w;
    }
  }

  const pr = 90 * p.pickupMul * 1.7;
  let nearGem: { x: number; y: number } | null = null;
  let nearDist = 1e9;
  for (const g of sim.gems) {
    const dx = g.x - p.x;
    const dy = g.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    if (g.kind === 'heal' && p.hp >= p.maxHp) continue;
    if (d < pr && d > 30) {
      const w = 0.4 * (1 - d / pr);
      fx += (dx / d) * w;
      fy += (dy / d) * w;
    }
    if (d < nearDist) {
      nearDist = d;
      nearGem = g;
    }
  }
  if (nearGem && nearDist > 20) {
    const w = nearDist < 260 ? 0.9 : 0.55;
    fx += ((nearGem.x - p.x) / nearDist) * w;
    fy += ((nearGem.y - p.y) / nearDist) * w;
  }
  if (!nearGem && Math.abs(fx) + Math.abs(fy) < 0.05) {
    const a = sim.t * 0.7;
    fx += Math.cos(a) * 0.4;
    fy += Math.sin(a * 1.3) * 0.4;
  }

  const len = Math.hypot(fx, fy);
  if (len < 0.02) {
    sim.setMove(0, 0);
  } else {
    const k = Math.min(1, len);
    sim.setMove((fx / len) * k, (fy / len) * k);
  }
}

export interface BotRun extends RunSummary {
  seed: number;
  deaths: number;
  maxAlive: number;
  minHp: number;
  pickLog: string[];
}

export function playRun(seed: number, skill: 'good' | 'idle' = 'good', width = 720, height = 1560): BotRun {
  const sim = new Sim({ width, height, seed });
  sim.start(seed);
  let guard = 0;
  let maxAlive = 0;
  let minHp = sim.player.maxHp;
  const pickLog: string[] = [];

  while (sim.phase !== 'over' && guard++ < 60 * 240) {
    if (sim.phase === 'levelup') {
      const i = botPickUpgrade(sim);
      pickLog.push(sim.choices[i].id + ':' + sim.choices[i].level);
      sim.choose(i);
      continue;
    }
    if (skill === 'good') botSteer(sim);
    sim.step(DT);
    if (sim.enemies.length > maxAlive) maxAlive = sim.enemies.length;
    if (sim.player.hp < minHp) minHp = sim.player.hp;
  }

  return { ...sim.summary, seed, deaths: 0, maxAlive, minHp, pickLog };
}