declare const process: { argv: string[] };
import { Sim } from '../assets/scripts/core/index';

const seed = Number(process.argv[2] ?? 1000);
const sim = new Sim({ width: 720, height: 1560, seed });
sim.start(seed);
const DT = 1 / 60;
let guard = 0;
let nextLog = 5;
const PRIORITY = ['aura', 'pulse', 'blade', 'bolt', 'missile', 'warhead', 'overclock', 'phase', 'crit', 'plating', 'battery', 'nanite', 'magnet', 'thruster', 'patch', 'tune', 'cool'];

const stat = { shots: 0, hits: 0, dmg: 0, deaths: 0, lost: 0, hitsTaken: 0 };
const bySrc: Record<string, number> = {};

const hitLog: string[] = [];
const origHurt = sim.hurt.bind(sim);
sim.hurt = (amount: number) => {
  const before = sim.player.hp;
  origHurt(amount);
  const d = before - sim.player.hp;
  if (d > 0) {
    stat.lost += d;
    stat.hitsTaken++;
    const p = sim.player;
    let ne = 1e9, neKind = '';
    for (const e of sim.enemies) {
      const gap = Math.hypot(e.x - p.x, e.y - p.y) - e.r;
      if (gap < ne) { ne = gap; neKind = e.kind; }
    }
    let nb = 1e9;
    for (const b of sim.ebullets) nb = Math.min(nb, Math.hypot(b.x - p.x, b.y - p.y) - b.r);
    hitLog.push(`${sim.t.toFixed(1)}s -${d.toFixed(0)} enemy:${neKind}@${ne.toFixed(0)} bullet@${nb.toFixed(0)}`);
  }
};

while (sim.phase !== 'over' && guard++ < 60 * 200) {
  if (sim.phase === 'levelup') {
    let best = 0, rank = 999;
    sim.choices.forEach((c, i) => { const r = PRIORITY.indexOf(c.id); if (r >= 0 && r < rank) { rank = r; best = i; } });
    const c = sim.choices[best];
    console.log(`  [${sim.t.toFixed(1)}s] pick ${c.name} Lv.${c.level} (${c.text})`);
    sim.choose(best);
    continue;
  }
  const p = sim.player;
  let fx = 0, fy = 0;
  for (const e of sim.enemies) {
    const dx = p.x - e.x, dy = p.y - e.y; const d = Math.hypot(dx, dy) || 1;
    const range = e.kind === 'elite' ? 330 : 210;
    if (d < range) { const w = Math.pow(1 - d / range, 1.5) * (e.kind === 'elite' ? 3.5 : 1); fx += (dx / d) * w; fy += (dy / d) * w; }
  }
  for (const b of sim.ebullets) {
    const dx = p.x - b.x, dy = p.y - b.y; const d = Math.hypot(dx, dy) || 1;
    if (d < 130) { const speed = Math.hypot(b.vx, b.vy) || 1; const side = dx * b.vy - dy * b.vx >= 0 ? 1 : -1; const w = (1 - d / 130) * 4; fx += (-b.vy / speed) * side * w; fy += (b.vx / speed) * side * w; }
  }
  const pr = 95 * p.pickupMul * 1.7;
  let ng: { x: number; y: number } | null = null, nd = 1e9;
  for (const g of sim.gems) {
    const dx = g.x - p.x, dy = g.y - p.y; const d = Math.hypot(dx, dy) || 1;
    if (g.kind === 'heal' && p.hp >= p.maxHp) continue;
    if (d < pr && d > 30) { const w = 0.4 * (1 - d / pr); fx += (dx / d) * w; fy += (dy / d) * w; }
    if (d < nd) { nd = d; ng = g; }
  }
  if (ng && nd > 20) { const w = nd < 260 ? 0.9 : 0.55; fx += ((ng.x - p.x) / nd) * w; fy += ((ng.y - p.y) / nd) * w; }
  const len = Math.hypot(fx, fy);
  if (len < 0.02) sim.setMove(0, 0); else { const k = Math.min(1, len); sim.setMove((fx / len) * k, (fy / len) * k); }

  sim.step(DT);
  for (const ev of sim.drainEvents()) {
    if (ev.type === 'shoot') stat.shots++;
    else if (ev.type === 'hit') { stat.hits++; stat.dmg += ev.amount; bySrc[ev.src] = (bySrc[ev.src] ?? 0) + ev.amount; }
    else if (ev.type === 'death') stat.deaths++;
  }

  if (sim.t >= nextLog) {
    const kinds: Record<string, number> = {};
    for (const e of sim.enemies) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
    const avgD = sim.enemies.length ? (sim.enemies.reduce((s, e) => s + Math.hypot(e.x - p.x, e.y - p.y), 0) / sim.enemies.length).toFixed(0) : '-';
    console.log(
      `t=${sim.t.toFixed(0).padStart(2)} hp=${p.hp.toFixed(0).padStart(3)} lv=${p.level} xp=${p.xp.toFixed(0)}/${p.xpNext} kills=${sim.kills} alive=${sim.enemies.length} avgDist=${avgD} ` +
      `wpn=${Object.entries(p.weapons).map(([k, v]) => k + v.lv).join(',')} pas=${Object.entries(p.passives).map(([k, v]) => k + v).join(',')} ` +
      `| 5s: shots=${stat.shots} hits=${stat.hits} dmg=${stat.dmg} deaths=${stat.deaths} lost=${stat.lost.toFixed(0)}x${stat.hitsTaken} | ` + JSON.stringify(kinds),
    );
    stat.shots = stat.hits = stat.dmg = stat.deaths = stat.lost = stat.hitsTaken = 0;
    nextLog += 5;
  }
}
console.log('src dmg:', JSON.stringify(bySrc));
console.log('hits taken:\n  ' + hitLog.join('\n  '));
console.log('END', JSON.stringify(sim.summary));