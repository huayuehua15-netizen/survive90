import test from 'node:test';
import assert from 'node:assert/strict';
import { LeaderboardStore, sanitizeName, validateSoloSummary } from '../server/src/leaderboard';
import type { RunSummary } from '../assets/scripts/core/sim';

function validSummary(overrides: Partial<RunSummary> = {}): RunSummary {
  const base: RunSummary = {
    score: 0,
    kills: 120,
    level: 8,
    time: 90,
    hp: 80,
    victory: true,
    killScore: 4200,
    levelScore: 320,
    hpScore: 160,
    timeScore: 720,
    clearScore: 500,
    mode: 'solo',
  };
  base.score = base.killScore + base.levelScore + base.hpScore + base.timeScore + base.clearScore;
  return { ...base, ...overrides, score: overrides.score ?? base.score };
}

test('sanitizeName 去除控制字符并限制长度', () => {
  assert.equal(sanitizeName('  <b>猫猫</b>\n', '兜底'), 'b猫猫/b');
  assert.equal(sanitizeName('', '兜底'), '兜底');
  assert.equal(sanitizeName(undefined, '兜底'), '兜底');
  assert.equal(Array.from(sanitizeName('一二三四五六七八九十甲乙丙丁', '兜底')).length, 12);
});

test('validateSoloSummary 接受合法成绩并拒绝篡改', () => {
  const good = validSummary();
  const ok = validateSoloSummary(good);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.mode, 'solo');
    assert.equal(ok.value.score, good.score);
  }

  // 改总分
  assert.equal(validateSoloSummary({ ...good, score: good.score + 50 }).ok, false);
  // 改分项（总分未同步改动）
  assert.equal(validateSoloSummary({ ...good, levelScore: good.levelScore + 40 }).ok, false);
  // 击杀分超出 5~300/只 的合理区间
  assert.equal(validateSoloSummary({ ...good, kills: 2, killScore: 4000, score: good.score - 4200 + 4000 }).ok, false);
  // 击杀分与击杀数不匹配
  assert.equal(validateSoloSummary({ ...good, kills: 1, killScore: 5000, score: good.score - 4200 + 5000 }).ok, false);
  // 未满 90 秒却声称通关
  assert.equal(validateSoloSummary({ ...good, time: 30, timeScore: 240, victory: true }).ok, false);
  // NaN / 缺字段 / 非法生命
  assert.equal(validateSoloSummary({ ...good, score: NaN }).ok, false);
  assert.equal(validateSoloSummary({ ...good, hp: 99999 }).ok, false);
  assert.equal(validateSoloSummary(null).ok, false);

  // 未通关正常死亡成绩
  const dead = validSummary({ victory: false, time: 52.4, killScore: 900, level: 5, hp: 0 });
  dead.timeScore = 52 * 8;
  dead.levelScore = 5 * 40;
  dead.hpScore = 0;
  dead.clearScore = 0;
  dead.score = dead.killScore + dead.timeScore + dead.levelScore;
  assert.equal(validateSoloSummary(dead).ok, true);
});

test('排行榜排序、周榜、双人榜与名次正确', () => {
  const DAY = 24 * 3600 * 1000;
  const now = 1_800_000_000_000;
  const store = new LeaderboardStore({ file: null, now: () => now });

  const low = store.add({ name: '甲', score: 3000, time: 90, level: 7, kills: 100, victory: true, mode: 'solo', at: now - 10 * DAY });
  const mid = store.add({ name: '乙', score: 5000, time: 90, level: 9, kills: 150, victory: true, mode: 'solo', at: now - 2 * DAY });
  const top = store.add({ name: '丙', score: 7000, time: 90, level: 11, kills: 200, victory: true, mode: 'solo', at: now - 1 * DAY });
  const coop = store.add({ name: '甲 & 乙', score: 9000, time: 90, level: 12, kills: 240, victory: true, mode: 'coop', verified: true, partners: ['甲', '乙'], at: now - 1 * DAY });

  const all = store.list('all', 10);
  assert.deepEqual(all.map((e) => e.name), ['甲 & 乙', '丙', '乙', '甲']);
  assert.equal(all[0].score, 9000);

  const week = store.list('week', 10);
  assert.deepEqual(week.map((e) => e.name), ['甲 & 乙', '丙', '乙']);
  assert.equal(week.some((e) => e.name === '甲'), false);

  const coopList = store.list('coop', 10);
  assert.equal(coopList.length, 1);
  assert.equal(coopList[0].id, coop.entry.id);
  assert.equal(coopList[0].verified, true);
  assert.deepEqual(coopList[0].partners, ['甲', '乙']);

  // add() 返回提交当时的名次；历史名次用 rankOf 查询
  assert.equal(coop.rank, 1);
  assert.equal(top.rank, 1);
  assert.equal(store.rankOf(top.entry.id, 'all'), 2);
  assert.equal(store.rankOf(mid.entry.id, 'all'), 3);
  assert.equal(store.rankOf(coop.entry.id, 'coop'), 1);
  assert.equal(store.bestFor('丙'), 7000);
  assert.equal(store.bestFor('甲'), 3000);
  assert.equal(store.list('all', 2).length, 2);
  void low;
});

test('超出容量时裁剪并保留高分', () => {
  const store = new LeaderboardStore({ file: null, maxEntries: 5 });
  for (let i = 0; i < 12; i++) {
    store.add({ name: 'P' + i, score: i * 100, time: 90, level: 3, kills: 10, victory: true, mode: 'solo' });
  }
  assert.equal(store.size, 5);
  const top = store.list('all', 10);
  assert.equal(top.length, 5);
  assert.equal(top[0].score, 1100);
  assert.equal(top[4].score, 700);
});
