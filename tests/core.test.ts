import test from 'node:test';
import assert from 'node:assert/strict';
import { BOMBER, CHARGER, COOP, ELITE_RAGE, EVENTS, MAX_SLOTS, PLAYER_BASE, Sim, applyUpgrade, computeSteer, getBlades, ownedSlots, pickAutopilotChoice, rollUpgrades } from '../assets/scripts/core/index';

function makeCoop(seed = 7): Sim {
  const s = new Sim({ width: COOP.ARENA_W, height: COOP.ARENA_H, players: 2, seed });
  s.start(seed, 2);
  return s;
}

function clearThreats(s: Sim): void {
  s.enemies.length = 0;
  s.ebullets.length = 0;
}

test('solo revive() 只可用一次，恢复 50% 生命并清场，之后仍可通关', () => {
  const s = new Sim({ width: 720, height: 1560, seed: 123 });
  s.start(123);
  for (let i = 0; i < 20; i++) {
    clearThreats(s);
    s.step(1 / 60);
  }
  const p = s.player;
  p.invuln = 0;
  s.hurt(99999, 0);
  assert.equal(s.phase, 'over');
  assert.equal(s.victory, false);
  assert.equal(s.reviveUsed, false);

  // 模拟战场遗留弹幕和近身敌人
  s.ebullets.push({ id: 99, x: p.x + 10, y: p.y, vx: 0, vy: 0, r: 7, dmg: 8, life: 2 });
  s.enemies.push({
    id: 98, kind: 'mite', x: p.x + 30, y: p.y, hp: 10, maxHp: 13, r: 15, speed: 0, dmg: 7, score: 10,
    kx: 0, ky: 0, flash: 0, atkCd: 0, bladeT: 0, shootCd: 0, ang: 0, wob: 0, state: 0, timer: 0,
  });

  assert.equal(s.revive(), true);
  assert.equal(s.phase, 'playing');
  assert.equal(s.victory, false);
  assert.equal(s.reviveUsed, true);
  assert.ok(Math.abs(p.hp - Math.ceil(p.maxHp * 0.5)) <= 1, `hp=${p.hp}`);
  assert.ok(p.invuln > 0);
  assert.equal(s.ebullets.length, 0);
  assert.equal(s.enemies.some((e) => Math.hypot(e.x - p.x, e.y - p.y) < 120), false);

  // 第二次复活无效
  assert.equal(s.revive(), false);

  // 时间到仍能正常结算胜利
  s.t = s.duration - 0.02;
  for (let i = 0; i < 5 && s.phase === 'playing'; i++) {
    clearThreats(s);
    s.step(1 / 60);
  }
  assert.equal(s.phase, 'over');
  assert.equal(s.victory, true);
  assert.equal(s.summary.victory, true);
  assert.equal(s.summary.mode, 'solo');
  assert.equal(s.revive(), false);
});

test('双人走位互不干扰且受场地边界约束', () => {
  const s = makeCoop(7);
  const [p0, p1] = s.players;
  assert.equal(s.playerCount, 2);
  assert.ok(p0.x < 0 && p1.x > 0);
  s.setMove(1, 0, 0);
  s.setMove(-1, 0, 1);
  for (let i = 0; i < 30; i++) {
    clearThreats(s);
    s.step(1 / 60);
  }
  assert.ok(p0.x > -40, `p0.x=${p0.x}`);
  assert.ok(p1.x < 40, `p1.x=${p1.x}`);
  assert.ok(Math.abs(p0.y) < 40 && Math.abs(p1.y) < 40);
  // 持续向右 4 秒应停在右墙
  for (let i = 0; i < 240; i++) {
    clearThreats(s);
    s.players[0].invuln = 5;
    s.players[1].invuln = 5;
    s.step(1 / 60);
  }
  assert.ok(p0.x <= s.w / 2 - 25.99 && p0.x >= s.w / 2 - 30, `p0.x=${p0.x}`);
});

test('双人大地图：场地 1440×2560、敌人上限放宽、出怪以某个玩家为中心且落在视野外', () => {
  const s = makeCoop(21);
  assert.equal(s.w, 1440);
  assert.equal(s.h, 2560);
  assert.equal(s.w, COOP.ARENA_W);
  assert.ok(s.maxEnemies > 120, `maxEnemies=${s.maxEnemies}`);
  assert.equal(s.spawnR, 900);
  // 两人拉开到对角，出怪点应贴着某一个玩家，而不是落在两人中间的空地
  s.players[0].x = 520;
  s.players[0].y = 900;
  s.players[1].x = -520;
  s.players[1].y = -900;
  for (let i = 0; i < 60; i++) {
    const e = s.spawnAt('mite', i * 0.7);
    const d0 = Math.hypot(e.x - s.players[0].x, e.y - s.players[0].y);
    const d1 = Math.hypot(e.x - s.players[1].x, e.y - s.players[1].y);
    const d = Math.min(d0, d1);
    // 720×1280 视口的半对角线是 734，刷怪距离必须更大才在屏幕外
    assert.ok(d > 734 && d < 960, `i=${i} dist=${d.toFixed(1)}`);
  }
});

test('双人结算：存活生命合计按两人相加，明细之和等于总分', () => {
  const s = makeCoop(33);
  for (let i = 0; i < 60; i++) {
    clearThreats(s);
    s.step(1 / 60);
  }
  s.players[0].hp = 40;
  s.players[1].hp = 60;
  const sum = s.summary;
  assert.equal(sum.hp, 100);
  assert.equal(sum.hpScore, 200);
  assert.equal(sum.score, sum.killScore + sum.levelScore + sum.hpScore + sum.timeScore + sum.clearScore);
});

test('双人共享经验与等级，升级时各自独立选卡与重置', () => {
  const s = makeCoop(11);
  s.addXp(400, 0);
  assert.equal(s.phase, 'levelup');
  const lvl = s.players[0].level;
  assert.ok(lvl > 1);
  assert.equal(s.players[1].level, lvl);
  const gained = lvl - 1;
  assert.equal(s.pendingFor(0), gained);
  assert.equal(s.pendingFor(1), gained);
  assert.equal(s.choicesFor(0).length, 3);
  assert.equal(s.choicesFor(1).length, 3);

  // 重置次数独立
  assert.equal(s.rerollsFor(0), 2);
  assert.equal(s.rerollsFor(1), 2);
  assert.equal(s.reroll(0), true);
  assert.equal(s.rerollsFor(0), 1);
  assert.equal(s.rerollsFor(1), 2);
  assert.equal(s.choicesFor(0).length, 3);

  // 记录选卡前状态，验证只影响自己
  const p0 = s.players[0];
  const p1 = s.players[1];
  const before0 = JSON.stringify({ w: p0.weapons, p: p0.passives, hp: p0.hp });
  const before1 = JSON.stringify({ w: p1.weapons, p: p1.passives, hp: p1.hp });
  assert.equal(s.choose(0, 0), true);
  const after0 = JSON.stringify({ w: p0.weapons, p: p0.passives, hp: p0.hp });
  const after1 = JSON.stringify({ w: p1.weapons, p: p1.passives, hp: p1.hp });
  assert.notEqual(after0, before0);
  assert.equal(after1, before1);

  // 0 号选完但 1 号未选，仍暂停；1 号全部选完才恢复
  while (s.pendingFor(0) > 0) assert.equal(s.choose(0, 0), true);
  assert.equal(s.phase, 'levelup');
  assert.equal(s.pendingFor(1), gained);
  while (s.pendingFor(1) > 0) assert.equal(s.choose(0, 1), true);
  assert.equal(s.phase, 'playing');
});

test('倒地不立刻失败，队友靠近 2.4 秒后以 45% 生命救起', () => {
  const s = makeCoop(5);
  clearThreats(s);
  s.step(1 / 60);
  const [p0, p1] = s.players;
  p0.invuln = 0;
  s.hurt(99999, 0);
  assert.equal(p0.downed, true);
  assert.equal(p0.eliminated, false);
  assert.equal(s.phase, 'playing');
  assert.ok(Math.abs(p0.bleedOut - COOP.BLEED_OUT) < 0.5);
  let evs = s.drainEvents();
  const downEv = evs.find((e) => e.type === 'down');
  assert.ok(downEv && downEv.type === 'down' && downEv.slot === 0 && downEv.x === p0.x);

  // 把救援者放到身边
  p0.x = 0;
  p0.y = 0;
  p1.x = 40;
  p1.y = 0;
  p1.hp = p1.maxHp;
  let elapsed = 0;
  for (let i = 0; i < 220 && p0.downed; i++) {
    p1.invuln = 5;
    clearThreats(s);
    s.step(1 / 60);
    elapsed += 1 / 60;
  }
  assert.equal(p0.downed, false);
  assert.equal(p0.eliminated, false);
  assert.ok(elapsed >= COOP.RESCUE_TIME - 0.08 && elapsed <= COOP.RESCUE_TIME + 0.3, `elapsed=${elapsed}`);
  assert.ok(Math.abs(p0.hp - Math.round(p0.maxHp * COOP.REVIVE_HP_RATIO)) <= 1, `hp=${p0.hp}`);
  assert.ok(p0.invuln > 0);
  evs = s.drainEvents();
  assert.ok(evs.some((e) => e.type === 'revive' && e.slot === 0));
  assert.equal(s.phase, 'playing');
});

test('流血耗尽后出局，剩余队友仍可通关；全员倒地立即失败', () => {
  const s = makeCoop(9);
  clearThreats(s);
  s.step(1 / 60);
  const [p0, p1] = s.players;
  p0.invuln = 0;
  s.hurt(99999, 0);
  p0.x = -280;
  p1.x = 280;
  p1.hp = p1.maxHp;
  for (let i = 0; i < 1400 && !p0.eliminated && s.phase === 'playing'; i++) {
    p1.invuln = 5;
    clearThreats(s);
    p1.x = 280;
    p1.y = 0;
    s.step(1 / 60);
  }
  assert.equal(p0.eliminated, true);
  assert.equal(s.phase, 'playing');
  assert.equal(s.players.some((p) => !p.downed && !p.eliminated), true);
  const evs = s.drainEvents();
  assert.ok(evs.some((e) => e.type === 'eliminated' && e.slot === 0));

  // 最后一人倒地 -> 立即团灭
  p1.invuln = 0;
  s.hurt(99999, 1);
  assert.equal(s.phase, 'over');
  assert.equal(s.victory, false);
  assert.equal(s.summary.mode, 'coop');
  assert.equal(s.summary.hp, 0);

  // 队友出局但另一人活到 90 秒 -> 团队胜利
  const s2 = makeCoop(13);
  clearThreats(s2);
  s2.step(1 / 60);
  const q0 = s2.players[0];
  const q1 = s2.players[1];
  q0.eliminated = true;
  q0.downed = false;
  q0.hp = 0;
  q1.invuln = 20;
  s2.t = s2.duration - 1 / 120;
  clearThreats(s2);
  s2.step(1 / 60);
  assert.equal(s2.phase, 'over');
  assert.equal(s2.victory, true);
  assert.equal(s2.summary.mode, 'coop');
  assert.ok(s2.summary.clearScore === 500);
});

test('飞刃按角色归属独立，断线托管会爬向队友/主动救队友', () => {
  const s = makeCoop(21);
  s.players[0].weapons.blade = { lv: 1, t: 0 };
  assert.ok(getBlades(s, 0).length > 0);
  assert.equal(getBlades(s, 1).length, 0);
  s.players[1].weapons.blade = { lv: 1, t: 0 };
  assert.ok(getBlades(s, 1).length > 0);

  const [p0, p1] = s.players;
  p0.downed = true;
  p0.eliminated = false;
  p0.x = 0;
  p0.y = 0;
  p1.downed = false;
  p1.eliminated = false;
  p1.x = 200;
  p1.y = 0;
  const vDowned = computeSteer(s, 0);
  assert.ok(vDowned.mx > 0.5, `downed steer ${JSON.stringify(vDowned)}`);
  const vRescuer = computeSteer(s, 1);
  assert.ok(vRescuer.mx < -0.2, `rescuer steer ${JSON.stringify(vRescuer)}`);
  const choice = pickAutopilotChoice(s.choicesFor(0));
  assert.ok(choice >= 0);
});

test('技能槽上限 10：满槽后不再出现新技能，只出已有技能的升级', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 31 });
  s.start(31);
  const p = s.player;
  p.weapons = {
    pulse: { lv: 5, t: 0 },
    blade: { lv: 4, t: 0 },
    aura: { lv: 4, t: 0 },
    missile: { lv: 4, t: 0 },
    bolt: { lv: 4, t: 0 },
  };
  p.passives = { warhead: 4, overclock: 4, thruster: 4, magnet: 3, plating: 4 };
  s.addXp(p.xpNext);
  assert.equal(s.phase, 'levelup');
  const opts = s.choicesFor(0);
  assert.ok(opts.length > 0);
  for (const o of opts) {
    if (o.kind === 'weapon') assert.ok(p.weapons[o.id as keyof typeof p.weapons], '满槽不应出现新武器 ' + o.id);
    if (o.kind === 'passive') assert.ok((p.passives[o.id as keyof typeof p.passives] ?? 0) > 0, '满槽不应出现新被动 ' + o.id);
  }
});

test('两个满级组件融合：出现融合卡，融合后组件消失、只占一个槽位', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 32 });
  s.start(32);
  const p = s.player;
  p.weapons.pulse = { lv: 5, t: 0 };
  p.weapons.missile = { lv: 5, t: 0 };
  assert.equal(ownedSlots(p), 2);

  s.addXp(p.xpNext);
  assert.equal(s.phase, 'levelup');
  const opts = s.choicesFor(0);
  const idx = opts.findIndex((o) => o.kind === 'fusion');
  assert.ok(idx >= 0, '没有融合选项：' + JSON.stringify(opts.map((o) => o.kind + ':' + o.id)));
  assert.equal(opts[idx].id, 'nova');

  assert.equal(s.choose(idx), true);
  assert.equal(p.weapons.nova?.lv, 1);
  assert.equal(p.weapons.pulse, undefined);
  assert.equal(p.weapons.missile, undefined);
  assert.equal(ownedSlots(p), 1, '融合后应只占一个槽位');

  // 组件已被消耗，不再出现在升级池里
  const pool = rollUpgrades(s);
  assert.ok(!pool.some((o) => o.id === 'pulse' || o.id === 'missile'), '融合后组件不应再单独出现：' + JSON.stringify(pool.map((o) => o.id)));
});

test('崩解脉冲命中后爆炸并波及周围敌人', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 41 });
  s.start(41);
  const p = s.player;
  p.weapons = { nova: { lv: 1, t: 0 } };
  s.enemies.length = 0;
  for (let i = 0; i < 2; i++) {
    const e = s.spawnEnemy('shell', 140, i * 6);
    e.speed = 0;
    e.shootCd = 99;
  }
  for (let i = 0; i < 30; i++) s.step(1 / 60);
  const evs = s.drainEvents();
  assert.ok(evs.some((e) => e.type === 'boom'), '崩解脉冲命中后应产生爆炸');
  assert.ok(evs.some((e) => e.type === 'hit' && e.src === 'nova'), '应记录 nova 伤害来源');
});

test('满槽时仍可融合，融合后空出槽位并可继续拿新技能', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 34 });
  s.start(34);
  const p = s.player;
  p.weapons = {
    pulse: { lv: 5, t: 0 },
    missile: { lv: 5, t: 0 },
    blade: { lv: 4, t: 0 },
    aura: { lv: 4, t: 0 },
    bolt: { lv: 4, t: 0 },
  };
  p.passives = { warhead: 4, overclock: 4, thruster: 4, magnet: 3, plating: 4 };
  assert.equal(ownedSlots(p), MAX_SLOTS);

  s.addXp(p.xpNext);
  const opts = s.choicesFor(0);
  const idx = opts.findIndex((o) => o.kind === 'fusion');
  assert.ok(idx >= 0, '满槽也必须能选融合');
  assert.equal(s.choose(idx), true);
  assert.equal(p.weapons.nova?.lv, 1);
  assert.equal(ownedSlots(p), MAX_SLOTS - 1);

  // 空出的槽位可以再拿一个新技能；拿满后新技能被拒绝
  applyUpgrade(s, { id: 'nanite', kind: 'passive', name: '纳米修复', icon: 'ic_nanite', rarity: 'rare', level: 1, max: 4, text: '' }, 0);
  assert.equal(ownedSlots(p), MAX_SLOTS);
  applyUpgrade(s, { id: 'battery', kind: 'passive', name: '能量电池', icon: 'ic_battery', rarity: 'rare', level: 1, max: 4, text: '' }, 0);
  assert.equal(p.passives.battery, undefined, '满槽时不应再加入新被动');
});

test('无尽模式：超过 90 秒不结算，计时走已生存时间，波次继续刷怪', () => {
  const s = new Sim({ width: 1440, height: 2560, mode: 'endless', seed: 33 });
  s.start(33);
  assert.equal(s.endless, true);
  assert.equal(s.summary.mode, 'endless');
  assert.equal(s.clock, 0);

  s.t = 120;
  clearThreats(s);
  s.step(1 / 60);
  assert.equal(s.phase, 'playing');
  assert.equal(s.victory, false);
  assert.ok(s.clock >= 120, 'clock=' + s.clock);
  assert.ok(s.enemies.length > 0, '无尽模式 120 秒应有刷怪');
  assert.equal(s.summary.mode, 'endless');
});

test('冲锋者：先蓄力（原地不动、方向锁定），再沿锁定方向直线冲刺', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 51 });
  s.start(51);
  s.enemies.length = 0;
  const p = s.player;
  p.x = 0;
  p.y = 0;
  const e = s.spawnEnemy('charger', 300, 0);
  s.step(1 / 60);
  assert.equal(e.state, 1, '进入蓄力');
  const x0 = e.x;
  const ang0 = e.ang;
  for (let i = 0; i < 20; i++) s.step(1 / 60);
  assert.equal(e.state, 1, '蓄力期间保持状态');
  assert.ok(Math.abs(e.x - x0) < 1, `蓄力期间不应移动 x=${e.x}`);
  assert.equal(e.ang, ang0, '蓄力期间方向锁定');
  let dashed = false;
  for (let i = 0; i < 60; i++) {
    s.step(1 / 60);
    if ((e.state as number) === 2) {
      dashed = true;
      break;
    }
  }
  assert.ok(dashed, '蓄力结束应进入冲刺');
  const x1 = e.x;
  for (let i = 0; i < 8; i++) s.step(1 / 60);
  assert.ok(e.x < x1 - 40, `冲刺应沿锁定方向高速前进 x=${x1} → ${e.x}`);
});

test('自爆虫：点燃引线后爆炸伤害范围内玩家；引线期间被打死则不会爆', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 52 });
  s.start(52);
  s.enemies.length = 0;
  const p = s.player;
  p.x = 0;
  p.y = 0;
  p.weapons = {};
  const e = s.spawnEnemy('bomber', 80, 0);
  s.step(1 / 60);
  assert.equal(e.state, 1, '靠近后点燃引线');
  const hp0 = p.hp;
  for (let i = 0; i < 90 && s.enemies.some((x) => x.kind === 'bomber' && x.hp > 0); i++) s.step(1 / 60);
  assert.ok(p.hp < hp0, `应被爆炸波及 hp=${hp0} → ${p.hp}`);
  assert.equal(s.enemies.filter((x) => x.kind === 'bomber').length, 0, '引爆后自爆虫消失');
  assert.ok(s.events.some((ev) => ev.type === 'blast'), '应有爆炸事件');

  const s2 = new Sim({ width: 720, height: 1280, seed: 53 });
  s2.start(53);
  s2.enemies.length = 0;
  const p2 = s2.player;
  p2.x = 0;
  p2.y = 0;
  p2.weapons = {};
  const e2 = s2.spawnEnemy('bomber', 80, 0);
  s2.step(1 / 60);
  assert.equal(e2.state, 1);
  const hp2 = p2.hp;
  s2.hit(e2, 9999, 'pulse');
  assert.equal(e2.hp <= 0, true, '应被提前打死');
  for (let i = 0; i < 90; i++) s2.step(1 / 60);
  assert.ok(p2.hp >= hp2, `引线期间被打死不应爆炸 hp=${hp2} → ${p2.hp}`);
  assert.ok(!s2.events.some((ev) => ev.type === 'blast'), '不应出现爆炸事件');
});

test('母体血量过半进入二阶段：狂暴加速并释放环形弹幕 / 召唤小虫', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 61 });
  s.start(61);
  s.enemies.length = 0;
  const p = s.player;
  p.x = 0;
  p.y = 0;
  const e = s.spawnEnemy('elite', 240, 0);
  e.hp = e.maxHp * 0.6;
  s.step(1 / 60);
  assert.equal(e.state, 0, '血量高于一半不狂暴');
  e.hp = e.maxHp * ELITE_RAGE.HP_RATIO - 1;
  s.step(1 / 60);
  assert.equal(e.state, 1, '血量低于一半进入二阶段');
  assert.ok(s.events.some((ev) => ev.type === 'enrage'), '应有狂暴事件');
  s.ebullets.length = 0;
  let sawRing = false;
  let sawSummon = false;
  for (let i = 0; i < 60 * 10; i++) {
    s.step(1 / 60);
    if (s.ebullets.length >= ELITE_RAGE.RING_N) sawRing = true;
    if (s.enemies.length > 1) sawSummon = true;
    if (sawRing && sawSummon) break;
    p.hp = p.maxHp;
    p.x = 0;
    p.y = 0;
  }
  assert.ok(sawRing, '二阶段应释放环形弹幕');
  assert.ok(sawSummon, '二阶段应召唤小虫');
});

test('取舍卡：生效并附带代价，不占技能槽，每张每局只能拿一次', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 71 });
  s.start(71);
  const p = s.player;
  const slots0 = ownedSlots(p);
  const dmg0 = p.dmgMul;
  const card = { id: 'overload' as const, kind: 'deal' as const, name: '过载协议', icon: 'ic_overclock', rarity: 'epic' as const, level: 1, max: 1, text: '' };
  applyUpgrade(s, card);
  assert.ok(Math.abs(p.dmgMul - (dmg0 + 0.3)) < 1e-9, '伤害 +30%');
  assert.equal(p.maxHp, PLAYER_BASE.hp - 15, '生命上限 -15');
  assert.equal(ownedSlots(p), slots0, '不占技能槽');
  applyUpgrade(s, card);
  assert.ok(Math.abs(p.dmgMul - (dmg0 + 0.3)) < 1e-9, '同一张取舍卡不能重复拿');
  assert.equal(p.maxHp, PLAYER_BASE.hp - 15);

  // 已拿的取舍卡不再出现在随机池里
  for (let i = 0; i < 60; i++) {
    const opts = rollUpgrades(s, 0);
    assert.ok(!opts.some((o) => o.kind === 'deal' && o.id === 'overload'), '已拿过的取舍卡不应再出现');
  }

  // 代价真的生效：玻璃大炮受伤更痛，狂战回路持续掉血
  const s2 = new Sim({ width: 720, height: 1280, seed: 72 });
  s2.start(72);
  const q = s2.player;
  applyUpgrade(s2, { id: 'glass', kind: 'deal', name: '', icon: '', rarity: 'epic', level: 1, max: 1, text: '' });
  const hpA = q.hp;
  q.invuln = 0;
  s2.hurt(10, 0);
  assert.equal(Math.round(hpA - q.hp), 12, '受到的伤害 +20%');
  applyUpgrade(s2, { id: 'berserk', kind: 'deal', name: '', icon: '', rarity: 'epic', level: 1, max: 1, text: '' });
  const hpB = q.hp;
  for (let i = 0; i < 120; i++) s2.step(1 / 60);
  assert.ok(q.hp < hpB, `狂战回路应持续掉血 ${hpB} → ${q.hp}`);
});

test('危险区：站在圈内持续掉血，离开后不掉血', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 81 });
  s.start(81);
  s.enemies.length = 0;
  const p = s.player;
  p.x = 0;
  p.y = 0;
  s.hazards.push({ id: 1, x: 0, y: 0, r: EVENTS.HAZARD_R, life: 3, maxLife: EVENTS.HAZARD_LIFE, tick: 0 });
  const hp0 = p.hp;
  for (let i = 0; i < 90; i++) s.step(1 / 60);
  assert.ok(p.hp < hp0, `圈内应掉血 ${hp0} → ${p.hp}`);
  const hp1 = p.hp;
  p.x = EVENTS.HAZARD_R + 220;
  for (let i = 0; i < 90; i++) s.step(1 / 60);
  assert.equal(p.hp, hp1, '离开圈后不再掉血');
});

test('补给舱：站在旁边读条开启，掉落宝石与回血；无人读条会失效', () => {
  const s = new Sim({ width: 720, height: 1280, seed: 91 });
  s.start(91);
  s.enemies.length = 0;
  const p = s.player;
  p.x = 0;
  p.y = 0;
  p.hp = 40;
  s.pods.push({ id: 1, x: 40, y: 0, progress: 0, life: 15 });
  for (let i = 0; i < 90; i++) s.step(1 / 60);
  assert.equal(s.pods.length, 0, '读满后补给舱开启');
  assert.ok(s.events.some((ev) => ev.type === 'podopen'), '应有开启事件');
  for (let i = 0; i < 150; i++) {
    if (s.phase === 'levelup') s.choose(pickAutopilotChoice(s.choicesFor(0)));
    s.step(1 / 60);
  }
  assert.ok(p.hp > 40, `拾取回血后生命应上升 ${p.hp}`);
  assert.ok(p.level > 1, `拾取宝石后应升级 lv=${p.level}`);

  const s2 = new Sim({ width: 720, height: 1280, seed: 92 });
  s2.start(92);
  s2.enemies.length = 0;
  const p2 = s2.player;
  p2.x = 0;
  p2.y = 0;
  s2.pods.push({ id: 2, x: 500, y: 0, progress: 0, life: 1 });
  for (let i = 0; i < 90; i++) s2.step(1 / 60);
  assert.equal(s2.pods.length, 0, '无人读条应失效');
  assert.ok(!s2.events.some((ev) => ev.type === 'podopen'));
});
