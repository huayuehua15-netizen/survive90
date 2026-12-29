// 本地开发服务器：
//   1. 默认托管 Cocos 真实构建产物 build/web-mobile（存在时），并代理 /api、/ws 到联机后端；
//   2. 构建产物缺失或指定 --canvas 时，回退到 canvas2D 单人预览（dev/preview.ts）；
//   3. 自动拉起 Node 后端（server/dist/server.mjs），端口被占用且健康检查通过时直接复用。
import { build } from 'esbuild';
import { createServer, request as httpRequest } from 'node:http';
import net from 'node:net';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const port = Number(process.env.PORT || process.argv.find((a) => /^\d+$/.test(a)) || 5173);
const backendPort = Number(process.env.BACKEND_PORT || 8787);
const backendHost = '127.0.0.1';
const primaryWeb = path.join(root, 'build', 'web-mobile');
const fallbackWeb = path.join(root, 'static', 'web-mobile');
const webRoot = existsSync(path.join(primaryWeb, 'index.html')) ? primaryWeb : fallbackWeb;
const hasWeb = existsSync(path.join(webRoot, 'index.html'));
const canvasMode = args.has('--canvas') || !hasWeb;
if (args.has('--web') && !hasWeb) {
  console.error('未找到 build/web-mobile/index.html，请先用 Cocos Creator 构建 web-mobile。');
  process.exit(1);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.cconb': 'application/octet-stream',
};

const canvasPage = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>90秒生存 · preview</title>
<style>
html,body{margin:0;height:100%;background:#05070f;overflow:hidden}
body{display:grid;place-items:center}
canvas{display:block;touch-action:none;border-radius:6px}
</style>
</head>
<body>
<script type="module" src="/preview.js"></script>
</body>
</html>`;

if (canvasMode) {
  await build({
    entryPoints: [path.join(root, 'dev/preview.ts')],
    outfile: path.join(root, 'dev/out/preview.js'),
    bundle: true,
    format: 'esm',
    target: 'es2022',
    tsconfig: path.join(root, 'tsconfig.dev.json'),
    logLevel: 'warning',
  });
}

// ---------- 后端自动拉起 ----------
let backendChild = null;

async function backendHealthy() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 700);
    const res = await fetch(`http://${backendHost}:${backendPort}/api/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureBackend() {
  if (process.env.SURVIVE90_NO_BACKEND === '1') return;
  if (await backendHealthy()) {
    console.log(`[backend] 复用已在运行的 http://${backendHost}:${backendPort}`);
    return;
  }
  const entry = path.join(root, 'server', 'dist', 'server.mjs');
  if (!existsSync(entry)) {
    console.log('[backend] 未找到构建产物，先执行 build-server');
    const r = spawnSync(process.execPath, [path.join(root, 'tools', 'build-server.mjs')], { stdio: 'inherit', cwd: root });
    if (r.status !== 0 || !existsSync(entry)) {
      console.warn('[backend] 构建失败，跳过自动启动（/api 与 /ws 将返回 502）');
      return;
    }
  }
  backendChild = spawn(process.execPath, [entry], {
    cwd: root,
    env: { ...process.env, PORT: String(backendPort), HOST: backendHost },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  backendChild.stdout.on('data', (d) => process.stdout.write(`[backend] ${d}`));
  backendChild.stderr.on('data', (d) => process.stderr.write(`[backend] ${d}`));
  backendChild.on('exit', (code) => {
    console.log(`[backend] 已退出（code=${code}）`);
    backendChild = null;
  });
  for (let i = 0; i < 40; i++) {
    if (await backendHealthy()) {
      console.log(`[backend] 已启动 http://${backendHost}:${backendPort}`);
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  console.warn('[backend] 启动超时，/api 与 /ws 可能返回 502');
}

await ensureBackend();

// ---------- 代理 ----------
function proxyHttp(req, res) {
  const target = httpRequest(
    { host: backendHost, port: backendPort, method: req.method, path: req.url, headers: { ...req.headers, host: `${backendHost}:${backendPort}` } },
    (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    },
  );
  target.on('error', () => {
    res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'backend unavailable' }));
  });
  req.pipe(target);
}

function proxyUpgrade(req, socket, head) {
  const target = net.connect(backendPort, backendHost, () => {
    let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    raw += '\r\n';
    target.write(raw);
    if (head && head.length) target.write(head);
    socket.pipe(target);
    target.pipe(socket);
  });
  target.on('error', () => socket.destroy());
  socket.on('error', () => target.destroy());
}

// ---------- 静态文件 ----------
async function sendFile(res, file) {
  const info = await stat(file);
  if (!info.isFile()) throw new Error('not a file');
  const data = await readFile(file);
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': data.length,
    'cache-control': 'no-cache',
  });
  res.end(data);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let p = decodeURIComponent(url.pathname);
    if (p.startsWith('/api/')) {
      proxyHttp(req, res);
      return;
    }
    if (canvasMode) {
      if (p === '/' || p === '/index.html') {
        res.writeHead(200, { 'content-type': TYPES['.html'] });
        res.end(canvasPage);
        return;
      }
      if (p === '/preview.js') p = '/dev/out/preview.js';
      const file = path.normalize(path.join(root, p));
      if (!file.startsWith(root + path.sep) || !existsSync(file)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      await sendFile(res, file);
      return;
    }
    if (p === '/') p = '/index.html';
    const file = path.normalize(path.join(webRoot, p));
    if (!file.startsWith(webRoot + path.sep) || !existsSync(file)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    await sendFile(res, file);
  } catch (err) {
    res.writeHead(500);
    res.end(String(err));
  }
});

server.on('upgrade', (req, socket, head) => {
  if (!req.url || !req.url.startsWith('/ws')) {
    socket.destroy();
    return;
  }
  proxyUpgrade(req, socket, head);
});

server.listen(port, '0.0.0.0', () => {
  const mode = canvasMode ? 'canvas 单人预览' : 'Cocos build/web-mobile';
  console.log(`preview running: http://0.0.0.0:${port}/  (${mode}，/api 与 /ws 代理到 ${backendHost}:${backendPort})`);
});

function shutdown() {
  if (backendChild) {
    try {
      backendChild.kill();
    } catch {
      // ignore
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 800);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
