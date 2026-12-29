import test from 'node:test';
import assert from 'node:assert/strict';
import { COOP, DUEL, Sim } from '../assets/scripts/core/index';
import { INTERP_DELAY_MS, buildSnapshot, decodeSnapshot, encodeSnapshot } from '../assets/scripts/net/protocol';
import { SnapshotBuffer, applySnapshotToSim } from '../assets/scripts/net/interpolate';

function coopSim(seed: number): Sim {
  const s = new Sim({ width: COOP.ARENA_W, height: COOP.ARENA_H, players: 2, seed });
  s.start(seed, 2);
  return s;
}

function near(actual: number, expected: number, eps = 1e-2): void {
  assert.ok(Math.abs(actual - expected) <= eps, `actual=${actual} expected=${expected}`);
}

test('二进制快照编解码完整往返且体积受控', () => {
  const s = coopSim(31);
  for (let i = 0; i < 900; i++) s.step(1 / 60);
  s.addXp(25, 1);
  // 强制切换一次武器/被动以验证等级编码
  s.players[1].weapons.bolt = { lv: 2, t: 0.2 };
  s.players[1].passives.phase = 2;
  const now = 1700000000000;
  const a = buildSnapshot(s, 900, now, [false, true]);
  const buf = encodeSnapshot(a);
  assert.ok(buf.byteLength < 8000, `snapshot too large: ${buf.byteLength}`);
  const b = decodeSnapshot(buf);
  assert.equal(b.tick, 900);
  assert.equal(b.serverNow, now);
  assert.equal(b.phase, a.phase);
  assert.equal(b.victory, a.victory);
  assert.equal(b.kills, a.kills);
  assert.equal(b.killScore, a.killScore);
  assert.equal(b.level, a.level);
  near(b.t, a.t, 1e-3);
  assert.equal(b.players.length, 2);
  for (let i = 0; i < 2; i++) {
    const pa = a.players[i];
    const pb = b.players[i];
    assert.equal(pb.slot, pa.slot);
    assert.equal(pb.downed, pa.downed);
    assert.equal(pb.eliminated, pa.eliminated);
    assert.equal(pb.ai, pa.ai);
    near(pb.x, pa.x);
    near(pb.y, pa.y);
    near(pb.hp, pa.hp, 0.05);
    near(pb.aim, pa.aim, 1e-3);
    assert.equal(pb.level, pa.level);
    assert.deepEqual(pb.weapons, pa.weapons);
    assert.deepEqual(pb.passives, pa.passives);
  }
  assert.equal(b.enemies.length, a.enemies.length);
  for (let i = 0; i < a.enemies.length; i++) {
    assert.equal(b.enemies[i].id, a.enemies[i].id);
    assert.equal(b.enemies[i].kind, a.enemies[i].kind);
    near(b.enemies[i].x, a.enemies[i].x);
    near(b.enemies[i].y, a.enemies[i].y);
    near(b.enemies[i].hp, a.enemies[i].hp, 0.05);
  }
  assert.equal(b.bullets.length, a.bullets.length);
  assert.equal(b.gems.length, a.gems.length);
  assert.equal(b.ebullets.length, a.ebullets.length);
  assert.equal(b.missiles.length, a.missiles.length);
});

test('满编 120 敌人快照仍然小且稳定', () => {
  const s = coopSim(77);
  for (let i = 0; i < 120; i++) {
    s.spawnEnemy('mite', -300 + (i % 12) * 50, -500 + Math.floor(i / 12) * 90);
  }
  assert.ok(s.enemies.length >= 120);
  const snap = buildSnapshot(s, 1, Date.now(), [false, false]);
  const buf = encodeSnapshot(snap);
  assert.ok(buf.byteLength < 8192, `full snapshot bytes=${buf.byteLength}`);
  const dec = decodeSnapshot(buf);
  assert.ok(dec.enemies.length >= 120);
  assert.equal(dec.enemies[dec.enemies.length - 1].id, snap.enemies[snap.enemies.length - 1].id);
});

test('坏包解码抛出异常而不是静默产生脏数据', () => {
  const empty = new ArrayBuffer(4);
  assert.throws(() => decodeSnapshot(empty));
  const buf = encodeSnapshot(buildSnapshot(coopSim(1), 1, Date.now()));
  const cut = buf.slice(0, Math.max(8, buf.byteLength - 6));
  assert.throws(() => decodeSnapshot(cut));
});

test('快照应用后可复用 Sim/WorldView/Hud 渲染（分数与坐标一致）', () => {
  const s = coopSim(43);
  for (let i = 0; i < 300; i++) s.step(1 / 60);
  const snap = buildSnapshot(s, 300, Date.now(), [true, false]);
  const rs = new Sim({ width: COOP.ARENA_W, height: COOP.ARENA_H, players: 2 });
  rs.start(1, 2);
  applySnapshotToSim(rs, snap);
  assert.equal(rs.playerCount, 2);
  near(rs.t, s.t, 1e-3);
  assert.equal(rs.kills, s.kills);
  assert.equal(rs.killScore, s.killScore);
  assert.equal(rs.players[0].ai, true);
  assert.equal(rs.players[1].ai, false);
  near(rs.players[1].x, s.players[1].x);
  near(rs.players[1].y, s.players[1].y);
  assert.ok(Math.abs(rs.liveScore - s.liveScore) <= 2, `rs=${rs.liveScore} s=${s.liveScore}`);
});

test('SnapshotBuffer 根据时钟偏移与插值延迟做平滑插值', () => {
  const base = 100000;
  const s1 = coopSim(3);
  const s2 = coopSim(3);
  s2.players[1].x = s1.players[1].x + 100;
  const a = buildSnapshot(s1, 1, base, [false, false]);
  const b = buildSnapshot(s2, 2, base + 66, [false, false]);
  const buf = new SnapshotBuffer();
  buf.onPong(1000, base, 1000); // 客户端与服务器同钟
  buf.push(a);
  buf.push(b);
  // sample 接收客户端时钟：取服务端 base+33ms 对应的帧（客户端钟 1000 == 服务端 base）
  const mid = buf.sample(1000 + 33 + INTERP_DELAY_MS);
  assert.ok(mid);
  const x0 = a.players[1].x;
  near(mid!.players[1].x, x0 + 50, 0.8);
  // 晚于最新快照时取最新，不无限外推
  const latest = buf.sample(1000 + 5000);
  assert.ok(latest);
  near(latest!.players[1].x, x0 + 100, 0.01);
  assert.equal(latest!.tick, 2);
});

test('决斗快照：duel 字段往返一致，幻影对手不进快照，回放模拟能同步回合状态', () => {
  const s = new Sim({ width: DUEL.W, height: DUEL.H, players: 2, seed: 5, mode: 'duel' });
  s.start(5, 2);
  for (let i = 0; i < 300; i++) {
    if (s.phase === 'levelup') {
      s.autoPick(0);
      s.autoPick(1);
      continue;
    }
    s.step(1 / 60);
  }
  const a = buildSnapshot(s, 77, 1700000000000, [false, false]);
  assert.equal(a.duel.round, s.round);
  assert.deepEqual([a.duel.score0, a.duel.score1], [s.score[0], s.score[1]]);
  assert.equal(a.duel.phase, s.roundPhase === 'break' ? 1 : 0);
  assert.equal(a.duel.winner, s.duelWinner);
  assert.equal(a.enemies.some((e) => e.kind === 'duelist'), false, '幻影对手不应进快照');
  assert.equal(a.players.length, 2);
  assert.ok(Math.abs(a.players[0].x + DUEL.SPAWN_X) < 1e-3 && Math.abs(a.players[1].x - DUEL.SPAWN_X) < 1e-3);
  const b = decodeSnapshot(encodeSnapshot(a));
  assert.equal(b.duel.round, a.duel.round);
  assert.equal(b.duel.score0, a.duel.score0);
  assert.equal(b.duel.score1, a.duel.score1);
  assert.equal(b.duel.phase, a.duel.phase);
  assert.equal(b.duel.winner, a.duel.winner);
  near(b.duel.breakT, a.duel.breakT, 1e-3);

  // 回合切换 / 休息倒计时 / 胜者 都能带过去
  s.score = [1, 0];
  s.roundPhase = 'break';
  s.breakT = 2.5;
  s.round = 2;
  s.duelWinner = 0;
  const c = decodeSnapshot(encodeSnapshot(buildSnapshot(s, 78, 1700000000000, [false, false])));
  assert.deepEqual(c.duel, { round: 2, score0: 1, score1: 0, phase: 1, breakT: 2.5, winner: 0 });
  assert.equal(c.enemies.length, 0);

  // 回放侧：applySnapshotToSim 同步 duel 字段
  const replay = new Sim({ width: DUEL.W, height: DUEL.H, players: 2, seed: 6, mode: 'duel' });
  replay.start(6, 2);
  applySnapshotToSim(replay, c);
  assert.equal(replay.round, 2);
  assert.deepEqual(replay.score, [1, 0]);
  assert.equal(replay.roundPhase, 'break');
  near(replay.breakT, 2.5, 1e-3);
  assert.equal(replay.duelWinner, 0);
  assert.equal(replay.enemies.length, 0);
});
