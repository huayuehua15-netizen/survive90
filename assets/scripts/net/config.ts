// 正式联机服务器地址（部署到自己的服务器后填写，例如 'wss://game.example.com'）。
// 本地开发 / 浏览器预览留空即可自动推导（同源 / :8787）。
// TapTap 上架包无需改这里：构建时用 `node tools/build-taptap.mjs --server wss://...`（或环境变量
// SURVIVE90_ONLINE_SERVER）注入，见 docs/TapTap上架说明.md。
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
    for (const api of [(globalThis as any).tt, (globalThis as any).tap]) {
      if (api && typeof api.getLaunchOptionsSync === 'function') {
        const q = api.getLaunchOptionsSync()?.query;
        if (q && q[name]) return String(q[name]);
      }
    }
  } catch {
    // ignore
  }
  return null;
}

// TapTap H5 容器会在页面加载阶段注入全局 tap（官方判定方式：typeof tap.login === 'function'）
function isTapContainer(): boolean {
  const t = (globalThis as any).tap;
  return !!t && typeof t.login === 'function';
}

export function resolveServerUrls(): ServerUrls {
  const fromQuery = queryParam('server');
  if (fromQuery) {
    const u = normalizeCustom(fromQuery);
    if (u) return u;
  }

  // TapTap 上架包由构建脚本注入的服务器地址（window.__SURVIVE90_ONLINE_SERVER__）
  const injected = (globalThis as any).__SURVIVE90_ONLINE_SERVER__;
  if (typeof injected === 'string' && injected.trim()) {
    const u = normalizeCustom(injected);
    if (u) return u;
  }

  const custom = normalizeCustom(ONLINE_SERVER);
  if (custom) return custom;

  // TapTap H5 容器里页面与游戏包都托管在 TapTap 的域名下，同源地址并不是我们的后端，不能自动推导
  if (isTapContainer()) return { wsUrl: '', httpBase: '' };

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
