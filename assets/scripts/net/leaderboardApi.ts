import type { RunSummary } from '../core/sim';
import type { RankEntry, RankTab } from './protocol';

export type RequestJsonFn = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<any>;

export async function fetchLeaderboard(req: RequestJsonFn, tab: RankTab = 'all', limit = 50): Promise<RankEntry[]> {
  const data = await req('GET', `/api/leaderboard?tab=${encodeURIComponent(tab)}&limit=${limit}`);
  return Array.isArray(data?.entries) ? (data.entries as RankEntry[]) : [];
}

export async function submitSoloScore(req: RequestJsonFn, name: string, summary: RunSummary): Promise<{ rank: number }> {
  const data = await req('POST', '/api/scores', { name, summary });
  return { rank: Number(data?.rank || 0) };
}
