import { playRun } from './bot';
import type { BotRun } from './bot';

function pct(arr: number[], q: number): number {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

const N = 200;
const good: BotRun[] = [];
for (let i = 0; i < N; i++) good.push(playRun(1000 + i, 'good'));

const wins = good.filter(r => r.victory);
const winRate = wins.length / N;
const avg = (f: (r: BotRun) => number) => (good.reduce((s, r) => s + f(r), 0) / N).toFixed(1);

const hps = wins.map(r => r.hp).sort((a, b) => a - b);
const lowHp = wins.filter(r => r.hp < 30).length;
const dipped = (th: number) => good.filter(r => r.minHp <= th).length + '/' + N;
console.log(`good bot  win ${(winRate * 100).toFixed(1)}%`);
console.log(`  win hp  min ${hps.length ? hps[0] : '-'}  p10 ${hps.length ? pct(hps, 0.1) : '-'}  p50 ${hps.length ? pct(hps, 0.5) : '-'}  avg ${hps.length ? (hps.reduce((a, b) => a + b, 0) / hps.length).toFixed(0) : '-'}  (<30hp: ${lowHp})`);
console.log(`  dipped: <=60hp ${dipped(60)}  <=35hp ${dipped(35)}  <=15hp ${dipped(15)}  minHp avg ${avg(r => r.minHp)}`);
console.log(`  avg time ${avg(r => r.time)}s  level ${avg(r => r.level)}  kills ${avg(r => r.kills)}  score ${avg(r => r.score)}`);
console.log(`  score p10/p50/p90: ${pct(good.map(r => r.score), 0.1)} / ${pct(good.map(r => r.score), 0.5)} / ${pct(good.map(r => r.score), 0.9)}`);
console.log(`  maxAlive avg ${avg(r => r.maxAlive)}  win score avg ${(wins.reduce((s, r) => s + r.score, 0) / Math.max(1, wins.length)).toFixed(0)}`);

const buckets = [10, 20, 30, 45, 60, 75, 90];
const hist = new Map<number, number>();
for (const r of good) {
  if (r.victory) continue;
  const b = buckets.find(x => r.time < x) ?? 90;
  hist.set(b, (hist.get(b) ?? 0) + 1);
}
console.log('  deaths before: ' + buckets.map(b => `<${b}s:${hist.get(b) ?? 0}`).join('  '));

const lvlHist = new Map<number, number>();
for (const r of good) lvlHist.set(r.level, (lvlHist.get(r.level) ?? 0) + 1);
console.log('  levels: ' + [...lvlHist.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}:${v}`).join(' '));

const picks = new Map<string, number>();
for (const r of good) for (const p of r.pickLog) {
  const id = p.split(':')[0];
  picks.set(id, (picks.get(id) ?? 0) + 1);
}
console.log('  picks: ' + [...picks.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join('  '));

const idle: BotRun[] = [];
for (let i = 0; i < 30; i++) idle.push(playRun(5000 + i, 'idle'));
const idleAvgTime = (idle.reduce((s, r) => s + r.time, 0) / idle.length).toFixed(1);
console.log(`idle bot  avg death ${idleAvgTime}s  (min ${Math.min(...idle.map(r => r.time)).toFixed(1)} max ${Math.max(...idle.map(r => r.time)).toFixed(1)})`);

const sample = playRun(1000, 'good');
console.log('sample run picks: ' + sample.pickLog.join(' '));
console.log('sample summary:', JSON.stringify(sample));