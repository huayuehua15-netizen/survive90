// 抖音小游戏正式联机服务器地址（部署到自己的服务器后填写，例如 'wss://game.example.com'）。
// 本地开发 / 浏览器预览留空即可自动推导（同源 / :8787）。
export const ONLINE_SERVER = '';

export interface ServerUrls {
  wsUrl: string;
  httpBase: string;
}

function normalizeCustom(raw: string): ServerUrls | null {
  const s = raw.trim().replace(/\/+$/, '');
  if (!s) return null;
  let ws = s;
  if (ws.startsWith('http://')) ws = 'ws://' + ws.slice('http://'.length);
  else if (ws.startsWith('https://')) ws = 'wss://' + ws.slice('https://'.length);
  if (!ws.startsWith('ws://') && !ws.startsWith('wss://')) ws = 'ws://' + ws;
  const httpBase = ws
    .replace(/^wss:\/\//, 'https://')
    .replace(/^ws:\/\//, 'http://')
    .replace(/\/ws$/, '');
  const wsUrl = ws.endsWith('/ws') ? ws : ws + '/ws';
  return { wsUrl, httpBase };
}

function queryParam(name: string): string | null {
  try {
    const loc = (globalThis as any).location;
    if (loc && typeof loc.search === 'string') {
      const v = new URLSearchParams(loc.search).get(name);
      if (v) return v;
    }
    const tt = (globalThis as any).tt;
    if (tt && typeof tt.getLaunchOptionsSync === 'function') {
      const q = tt.getLaunchOptionsSync()?.query;
      if (q && q[name]) return String(q[name]);
    }
  } catch {
    // ignore
  }
  return null;
}

export function resolveServerUrls(): ServerUrls {
  const fromQuery = queryParam('server');
  if (fromQuery) {
    const u = normalizeCustom(fromQuery);
    if (u) return u;
  }

  const custom = normalizeCustom(ONLINE_SERVER);
  if (custom) return custom;

  try {
    const loc = (globalThis as any).location;
    if (loc && typeof loc.protocol === 'string' && loc.protocol.startsWith('http')) {
      const host = loc.hostname || '127.0.0.1';
      const isHttps = loc.protocol === 'https:';
      const wsScheme = isHttps ? 'wss' : 'ws';
      const httpScheme = isHttps ? 'https' : 'http';
      // 默认预览端口 5173（或 80/443 同源反代）直接同源走代理；其余静态端口默认连本机 8787
      if (loc.port === '5173' || loc.port === '' || loc.port === '80' || loc.port === '443') {
        return { wsUrl: `${wsScheme}://${loc.host}/ws`, httpBase: loc.origin };
      }
      return { wsUrl: `${wsScheme}://${host}:8787/ws`, httpBase: `${httpScheme}://${host}:8787` };
    }
  } catch {
    // ignore
  }

  return { wsUrl: '', httpBase: '' };
}
