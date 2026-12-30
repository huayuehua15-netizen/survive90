import test from 'node:test';
import assert from 'node:assert/strict';
import { DUEL, PLAYER_BASE, Sim } from '../assets/scripts/core/index';
import type { Enemy } from '../assets/scripts/core/index';

function makeDuel(seed = 11): Sim {
  const s = new Sim({ width: DUEL.W, height: DUEL.H, players: 2, seed, mode: 'duel' });
  s.start(seed, 2);
  return s;
}

function ghosts(s: Sim): Enemy[] {
  return s.enemies.filter((e) => e.ghost !== undefined);
}

// 清掉野怪只留两个幻影对手，避免随机刷怪干扰断言
function onlyGhosts(s: Sim): void {
  s.enemies = ghosts(s);
  s.ebullets.length = 0;
  s.gems.length = 0;
  (s as unknown as { eventQueue: unknown[] }).eventQueue.length = 0;
}

function extras(s: Sim, slot: number): string[] {
  const p = s.players[slot];
  return [...Object.keys(p.weapons).filter((k) => k !== 'pulse'), ...Object.keys(p.passives)];
}

test('1v1 决斗：开局双方拿到同一件补给、各带一个幻影对手，位置与血量正确', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 24; seed++) {
    const s = makeDuel(seed);
    assert.equal(s.duel, true);
    assert.equal(s.round, 1);
    assert.equal(s.roundPhase, 'fight');
    assert.deepEqual(s.score, [0, 0]);
    assert.equal(s.duelWinner, -1);
    const e0 = extras(s, 0);
    const e1 = extras(s, 1);
    assert.equal(e0.length, 1, '每人只多一件补给');
    assert.deepEqual(e0, e1, `seed ${seed} 双方补给应一致`);
    seen.add(e0[0]);
    const gs = ghosts(s);
    assert.equal(gs.length, 2);
    assert.deepEqual(gs.map((e) => e.ghost).sort(), [0, 1]);
    for (const g of gs) assert.equal(g.kind, 'duelist');
    assert.ok(Math.abs(s.players[0].x + DUEL.SPAWN_X) < 1e-6);
    assert.ok(Math.abs(s.players[1].x - DUEL.SPAWN_X) < 1e-6);
    // 开局补给若是被动可能改血量上限，但双方必须一致且满血
    const base = Math.round(PLAYER_BASE.hp * DUEL.HP_MUL);
    for (const p of s.players) {
      assert.ok(p.maxHp >= base, `maxHp=${p.maxHp}`);
      assert.equal(p.hp, p.maxHp);
    }
    assert.equal(s.players[0].maxHp, s.players[1].maxHp);
  }
  assert.ok(seen.size >= 4, `24 个种子应出现多种补给，实际 ${[...seen].join(',')}`);
});

test('1v1 决斗：命中幻影对手只扣对方血并计入伤害，不会伤到自己', () => {
  const s = makeDuel(5);
  onlyGhosts(s);
  const [a, b] = s.players;
  a.crit = 0;
  b.crit = 0;
  a.invuln = 0;
  b.invuln = 0;
  const gB = ghosts(s).find((e) => e.ghost === 1)!;
  const gA = ghosts(s).find((e) => e.ghost === 0)!;
  s.hit(gB, 12, 'pulse', 0, 0, 0, 0);
  assert.equal(b.hp, b.maxHp - 12);
  assert.equal(a.hp, a.maxHp);
  assert.equal(s.duelDamage[0], 12);
  assert.equal(s.duelDamage[1], 0);
  assert.ok(s.events.some((ev) => ev.type === 'hurt' && ev.slot === 1 && ev.from === 0));

  a.invuln = 0;
  s.hit(gA, 20, 'blade', 0, 0, 0, 1);
  assert.equal(a.hp, a.maxHp - 20);
  assert.equal(b.hp, b.maxHp - 12);
  assert.equal(s.duelDamage[1], 20);
});

test('1v1 决斗：脉冲瞄准对手而不是自己的幻影', () => {
  const s = makeDuel(81);
  onlyGhosts(s);
  // 开局有 1.2s 保护，等保护结束再验对射掉血
  for (let i = 0; i < 130; i++) s.step(1 / 60);
  const b0 = s.bullets.filter((b) => b.owner === 0);
  const b1 = s.bullets.filter((b) => b.owner === 1);
  assert.ok(b0.length > 0 && b1.length > 0, '双方都应开火');
  assert.ok(b0.every((b) => b.vx > 0), '左位应朝右打');
  assert.ok(b1.every((b) => b.vx < 0), '右位应朝左打');
  assert.ok(s.players[0].hp < s.players[0].maxHp && s.players[1].hp < s.players[1].maxHp, '对射双方都应掉血');
});

test('1v1 决斗：击倒对手进入休息，倒计时结束后自动开下一回合并重置装备', () => {
  const s = makeDuel(21);
  onlyGhosts(s);
  const [a, b] = s.players;
  a.crit = 0;
  a.invuln = 0;
  b.invuln = 0;
  b.hp = 6;
  const gB = ghosts(s).find((e) => e.ghost === 1)!;
  s.hit(gB, 30, 'pulse', 0, 0, 0, 0);
  assert.equal(b.hp, 0);
  assert.equal(s.roundPhase, 'fight', '击倒在同一帧末尾统一判定');
  s.step(1 / 60);
  assert.equal(s.roundPhase, 'break');
  assert.deepEqual(s.score, [1, 0]);
  assert.equal(s.round, 2);
  assert.ok(s.events.some((ev) => ev.type === 'roundEnd' && ev.winner === 0 && ev.score0 === 1 && ev.score1 === 0));
  // 休息中清场、不掉血
  s.step(1 / 60);
  assert.equal(s.roundPhase, 'break');
  assert.equal(s.enemies.length, 0);
  assert.equal(s.bullets.length, 0);
  // 休息结束后自动开新回合
  for (let i = 0; i < Math.ceil(DUEL.BREAK * 60) + 2; i++) s.step(1 / 60);
  assert.equal(s.roundPhase, 'fight');
  assert.equal(s.round, 2);
  assert.ok(s.t < 0.1, `新回合计时应从 0 重新开始 t=${s.t}`);
  assert.equal(s.players[0].hp, s.players[0].maxHp);
  assert.equal(s.players[1].hp, s.players[1].maxHp);
  assert.equal(ghosts(s).length, 2);
  assert.deepEqual(s.score, [1, 0]);
  for (const slot of [0, 1]) {
    assert.equal(extras(s, slot).length, 1, '新回合装备重置为 脉冲 + 一件补给');
    assert.equal(s.players[slot].level, 1);
  }
});

test('1v1 决斗：时间到按血量百分比判胜；完全相同判平局、重赛本回合', () => {
  const s = makeDuel(31);
  onlyGhosts(s);
  s.players[0].hp = 80;
  s.players[1].hp = 40;
  s.t = DUEL.DURATION - 0.01;
  s.step(1 / 60);
  assert.equal(s.roundPhase, 'break');
  assert.deepEqual(s.score, [1, 0]);
  assert.equal(s.round, 2);
  assert.ok(s.events.some((ev) => ev.type === 'roundEnd' && ev.winner === 0));

  const d = makeDuel(32);
  onlyGhosts(d);
  d.players[0].hp = 50;
  d.players[1].hp = 50;
  d.t = DUEL.DURATION - 0.01;
  d.step(1 / 60);
  assert.equal(d.roundPhase, 'break');
  assert.deepEqual(d.score, [0, 0]);
  assert.equal(d.round, 1, '平局不增加回合数');
  assert.ok(d.events.some((ev) => ev.type === 'roundEnd' && ev.winner === -1));
  for (let i = 0; i < Math.ceil(DUEL.BREAK * 60) + 2; i++) d.step(1 / 60);
  assert.equal(d.roundPhase, 'fight');
  assert.equal(d.round, 1);
  assert.equal(d.phase, 'playing');
  assert.equal(d.players[0].hp, d.players[0].maxHp);
});

test('1v1 决斗：同一帧双方同时倒下判平局，不记分', () => {
  const s = makeDuel(51);
  onlyGhosts(s);
  const [a, b] = s.players;
  a.invuln = 0;
  b.invuln = 0;
  a.crit = 0;
  b.crit = 0;
  a.hp = 5;
  b.hp = 5;
  const gA = ghosts(s).find((e) => e.ghost === 0)!;
  const gB = ghosts(s).find((e) => e.ghost === 1)!;
  s.hit(gB, 20, 'pulse', 0, 0, 0, 0);
  s.hit(gA, 20, 'pulse', 0, 0, 0, 1);
  assert.equal(s.roundPhase, 'fight', '同一帧内先不急着判');
  s.step(1 / 60);
  assert.equal(s.roundPhase, 'break');
  assert.deepEqual(s.score, [0, 0]);
  assert.equal(s.round, 1);
  assert.equal(s.phase, 'playing');
  assert.ok(s.events.some((ev) => ev.type === 'roundEnd' && ev.winner === -1));
});

test('1v1 决斗：三局两胜，先赢 2 回合结束整场', () => {
  const s = makeDuel(41);
  onlyGhosts(s);
  const finish = (loser: number) => {
    const w = 1 - loser;
    s.players[loser].invuln = 0;
    s.players[loser].hp = 1;
    s.players[w].crit = 0;
    s.players[w].invuln = 0;
    const g = ghosts(s).find((e) => e.ghost === loser)!;
    s.hit(g, 50, 'pulse', 0, 0, 0, w);
    s.step(1 / 60);
    for (let i = 0; i < Math.ceil(DUEL.BREAK * 60) + 2 && s.phase === 'playing' && s.roundPhase === 'break'; i++) s.step(1 / 60);
  };
  finish(1); // 0 号赢第 1 回合
  assert.deepEqual(s.score, [1, 0]);
  assert.equal(s.phase, 'playing');
  assert.equal(s.round, 2);
  finish(0); // 1 号赢第 2 回合
  assert.deepEqual(s.score, [1, 1]);
  assert.equal(s.phase, 'playing');
  assert.equal(s.round, 3);
  finish(1); // 0 号赢第 3 回合 → 2:1
  assert.deepEqual(s.score, [2, 1]);
  assert.equal(s.phase, 'over');
  assert.equal(s.duelWinner, 0);
  assert.equal(s.victory, true);

  // 1 号获胜时 victory 应为 false
  const t = makeDuel(42);
  onlyGhosts(t);
  for (let r = 0; r < 2; r++) {
    t.players[0].invuln = 0;
    t.players[0].hp = 1;
    t.players[1].crit = 0;
    t.players[1].invuln = 0;
    t.hit(ghosts(t).find((e) => e.ghost === 0)!, 50, 'pulse', 0, 0, 0, 1);
    t.step(1 / 60);
    for (let i = 0; i < Math.ceil(DUEL.BREAK * 60) + 2 && t.phase === 'playing' && t.roundPhase === 'break'; i++) t.step(1 / 60);
  }
  assert.equal(t.phase, 'over');
  assert.equal(t.duelWinner, 1);
  assert.equal(t.victory, false);
  assert.deepEqual(t.score, [0, 2]);
});

test('1v1 决斗：同一帧两人都升级时各自都能拿到选卡，托管兜底不会卡死', () => {
  const s = makeDuel(61);
  onlyGhosts(s);
  s.addXp(1000, 0);
  s.addXp(1000, 1);
  assert.equal(s.phase, 'levelup');
  for (const slot of [0, 1]) {
    assert.ok(s.pendingFor(slot) > 0);
    assert.equal(s.choicesFor(slot).length, 3, `slot ${slot} 应有 3 张卡`);
  }
  let guard = 0;
  while (s.phase === 'levelup' && guard++ < 200) {
    for (const slot of [0, 1]) {
      if (s.pendingFor(slot) > 0) assert.equal(s.autoPick(slot), true);
    }
  }
  assert.equal(s.phase, 'playing');
  assert.ok(guard < 200);
  assert.equal(s.pendingFor(0), 0);
  assert.equal(s.pendingFor(1), 0);
  // 两个人都升了级，经验各自独立
  assert.ok(s.players[0].level > 1 && s.players[1].level > 1);
});

test('1v1 决斗：只有 AI 一方升级时，玩家没有待选卡、AI 自己有 3 张卡可选', () => {
  const s = makeDuel(62);
  onlyGhosts(s);
  s.addXp(1000, 1);
  assert.equal(s.phase, 'levelup');
  assert.equal(s.pendingFor(0), 0, '玩家没有待选卡');
  assert.equal(s.choicesFor(0).length, 0, '玩家不该拿到空卡面');
  assert.ok(s.pendingFor(1) > 0);
  assert.equal(s.choicesFor(1).length, 3);
  // 替 AI 选完后直接回到对局，玩家不会被弹窗卡住
  while (s.phase === 'levelup' && s.pendingFor(1) > 0) {
    if (!s.choose(0, 1)) s.autoPick(1);
  }
  assert.equal(s.phase, 'playing');
  assert.equal(s.pendingFor(0), 0);
});
