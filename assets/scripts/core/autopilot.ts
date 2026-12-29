import { Sim } from './sim';
import type { UpgradeOption } from './upgrades';

const PRIORITY = [
  'nova', 'vortex', 'storm',
  'aura', 'pulse', 'blade', 'bolt', 'missile',
  'overload', 'berserk', 'glass', 'greed',
  'warhead', 'overclock', 'phase', 'crit', 'plating',
  'battery', 'nanite', 'magnet', 'thruster',
  'patch', 'tune', 'cool',
];

export function pickAutopilotChoice(choices: UpgradeOption[]): number {
  let best = 0;
  let bestRank = 999;
  choices.forEach((c, i) => {
    const rank = PRIORITY.indexOf(c.id);
    if (rank >= 0 && rank < bestRank) {
      bestRank = rank;
      best = i;
    }
  });
  return best;
}

// 纯计算走位向量：正常玩家躲怪躲弹吃宝石；倒地爬向队友；健康时优先靠近倒地队友救援
export function computeSteer(sim: Sim, slot = 0): { mx: number; my: number } {
  const p = sim.players[slot] || sim.player;

  if (p.eliminated) return { mx: 0, my: 0 };

  if (p.downed) {
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (let i = 0; i < sim.players.length; i++) {
      if (i === slot) continue;
      const q = sim.players[i];
      if (q.downed || q.eliminated) continue;
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = q;
      }
    }
    if (!best || bestD < 30) return { mx: 0, my: 0 };
    return { mx: (best.x - p.x) / bestD, my: (best.y - p.y) / bestD };
  }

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

  // 附近有倒地队友时优先赶去扶人（断线托管时也能救场）
  // 决斗：躲开对手的子弹（子弹是 sim.bullets，不属于敌弹）
  if (sim.duel) {
    for (const b of sim.bullets) {
      const rx = p.x - b.x;
      const ry = p.y - b.y;
      const sp = Math.hypot(b.vx, b.vy) || 1;
      const vx = b.vx / sp;
      const vy = b.vy / sp;
      const along = rx * vx + ry * vy;
      const perp = rx * -vy + ry * vx;
      if (along > -20 && along < 230 && Math.abs(perp) < 52) {
        const w = (1 - Math.max(0, along) / 230) * 5.0;
        const side = perp >= 0 ? 1 : -1;
        fx += -vy * side * w;
        fy += vx * side * w;
      }
    }
  }

  for (let i = 0; i < sim.players.length; i++) {
    if (i === slot) continue;
    const q = sim.players[i];
    if (!q.downed || q.eliminated) continue;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d < 520 && d > 24) {
      const w = d < 180 ? 3.2 : 2.0;
      fx += (dx / d) * w;
      fy += (dy / d) * w;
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
  if (nearGem && nearDist > 20 && !sim.players.some((q, i) => i !== slot && q.downed && !q.eliminated)) {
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
  if (len < 0.02) return { mx: 0, my: 0 };
  const k = Math.min(1, len);
  return { mx: (fx / len) * k, my: (fy / len) * k };
}
