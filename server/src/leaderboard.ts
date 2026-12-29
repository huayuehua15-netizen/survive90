import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { RunSummary } from '../../assets/scripts/core/sim';
import type { RankEntry, RankTab } from '../../assets/scripts/net/protocol';

const WEEK_MS = 7 * 24 * 3600 * 1000;

export function sanitizeName(raw: unknown, fallback = '幸存者', maxChars = 12): string {
  if (typeof raw !== 'string') return fallback;
  // 去掉控制字符与首尾空白，限制长度
  const cleaned = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
  const chars = Array.from(cleaned).slice(0, maxChars);
  const out = chars.join('').trim();
  return out || fallback;
}

export function defaultPlayerName(): string {
  return '幸存者' + String(1000 + Math.floor(Math.random() * 9000));
}

export function validateSoloSummary(raw: any): { ok: true; value: RunSummary } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: '参数格式错误' };
  const nums = ['score', 'kills', 'level', 'time', 'hp', 'killScore', 'levelScore', 'hpScore', 'timeScore', 'clearScore'];
  for (const k of nums) {
    if (typeof raw[k] !== 'number' || !Number.isFinite(raw[k])) return { ok: false, reason: `字段 ${k} 无效` };
  }
  const time = Number(raw.time);
  const kills = Math.round(raw.kills);
  const level = Math.round(raw.level);
  const hp = Number(raw.hp);
  const victory = raw.victory === true;
  if (raw.victory !== true && raw.victory !== false) return { ok: false, reason: 'victory 类型错误' };
  if (time < 0.5 || time > 90.01) return { ok: false, reason: '存活时间超出合理范围' };
  if (!Number.isInteger(kills) || kills < 0 || kills > 3000) return { ok: false, reason: '击杀数无效' };
  if (!Number.isInteger(level) || level < 1 || level > 60) return { ok: false, reason: '等级无效' };
  if (hp < 0 || hp > 600) return { ok: false, reason: '剩余生命无效' };
  if (victory && time < 89.5) return { ok: false, reason: '通关时间不一致' };

  const timeScore = Math.floor(Math.min(time, 90)) * 8;
  const levelScore = level * 40;
  const hpScore = Math.round(hp) * 2;
  const clearScore = victory ? 500 : 0;
  const killScore = Math.round(raw.killScore);
  if (killScore < 0 || killScore < 5 * kills - 1 || killScore > 300 * kills + 1) return { ok: false, reason: '击杀分与击杀数不匹配' };
  if (Math.abs(raw.timeScore - timeScore) > 1 || Math.abs(raw.levelScore - levelScore) > 1 || Math.abs(raw.hpScore - hpScore) > 1 || raw.clearScore !== clearScore) {
    return { ok: false, reason: '分项得分校验未通过' };
  }
  const score = killScore + timeScore + levelScore + hpScore + clearScore;
  if (Math.abs(raw.score - score) > 1) return { ok: false, reason: '总分校验未通过' };

  return {
    ok: true,
    value: {
      score,
      kills,
      level,
      time: Math.min(time, 90),
      hp: Math.round(hp),
      victory,
      killScore,
      levelScore,
      hpScore,
      timeScore,
      clearScore,
      mode: 'solo',
    },
  };
}

export interface LeaderboardStoreOptions {
  file?: string | null;
  maxEntries?: number;
  now?: () => number;
}

export class LeaderboardStore {
  private entries: RankEntry[] = [];
  private file: string | null;
  private maxEntries: number;
  private nowFn: () => number;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: LeaderboardStoreOptions = {}) {
    this.file = opts.file === undefined ? null : opts.file;
    this.maxEntries = opts.maxEntries ?? 2000;
    this.nowFn = opts.now ?? (() => Date.now());
    this.load();
  }

  private load(): void {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8'));
      if (Array.isArray(raw)) {
        this.entries = raw.filter(e => e && typeof e.score === 'number' && typeof e.name === 'string');
      }
    } catch {
      this.entries = [];
    }
  }

  list(tab: RankTab = 'all', limit = 50): RankEntry[] {
    const now = this.nowFn();
    let filtered = this.entries;
    if (tab === 'week') filtered = filtered.filter(e => now - e.at <= WEEK_MS);
    else if (tab === 'coop') filtered = filtered.filter(e => e.mode === 'coop');
    const sorted = [...filtered].sort((a, b) => b.score - a.score || b.at - a.at);
    return sorted.slice(0, Math.max(1, Math.min(200, limit)));
  }

  rankOf(id: string, tab: RankTab = 'all'): number {
    const all = this.list(tab, 100000);
    const idx = all.findIndex(e => e.id === id);
    return idx >= 0 ? idx + 1 : 0;
  }

  add(input: Omit<RankEntry, 'id' | 'at'> & { at?: number }): { entry: RankEntry; rank: number } {
    const entry: RankEntry = {
      ...input,
      name: sanitizeName(input.name, '幸存者', input.mode === 'coop' ? 40 : 12),
      id: randomBytes(8).toString('hex'),
      at: input.at ?? this.nowFn(),
    };
    this.entries.push(entry);
    this.prune();
    this.scheduleSave();
    return { entry, rank: this.rankOf(entry.id, entry.mode === 'coop' ? 'coop' : 'all') };
  }

  bestFor(name: string, mode?: 'solo' | 'coop'): number {
    let best = 0;
    for (const e of this.entries) {
      if (e.name !== name) continue;
      if (mode && e.mode !== mode) continue;
      if (e.score > best) best = e.score;
    }
    return best;
  }

  get size(): number {
    return this.entries.length;
  }

  private prune(): void {
    if (this.entries.length <= this.maxEntries) return;
    this.entries.sort((a, b) => b.score - a.score || b.at - a.at);
    this.entries.length = this.maxEntries;
  }

  private scheduleSave(): void {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 250);
    this.saveTimer.unref?.();
  }

  saveNow(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      writeFileSync(tmp, JSON.stringify(this.entries), 'utf8');
      renameSync(tmp, this.file);
    } catch (err) {
      console.error('leaderboard save failed:', err);
    }
  }

  close(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.saveNow();
  }
}
