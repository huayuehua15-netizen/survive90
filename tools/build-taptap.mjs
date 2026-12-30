// TapTap 上架包（H5 游戏形态）构建脚本：
//   1. 用 Cocos Creator 3.8.8 命令行构建 web-mobile → build/taptap-h5（debug=false）
//   2. 后处理 index.html：标题、viewport-fit=cover（让安全区 env() 生效）、可选注入联机服务器地址
//   3. 校验包体（入口、相对路径、体积）并打成「单层目录 + index.html」的 ZIP → build/taptap-h5.zip
//
// 用法：
//   node tools/build-taptap.mjs [--skip-build] [--server wss://game.example.com]
// 环境变量：
//   COCOS_CREATOR            CocosCreator 可执行文件路径（默认 D:/Cocos/Creator/3.8.8/CocosCreator.exe）
//   SURVIVE90_ONLINE_SERVER  同 --server：注入联机后端地址；不填则包为离线版（单人与 1v1 人机练习可玩）
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : '';
};

const TITLE = '90 秒生存';
const OUT_NAME = 'taptap-h5';
const outDir = path.join(root, 'build', OUT_NAME);
const zipPath = path.join(root, 'build', `${OUT_NAME}.zip`);
const configPath = path.join(root, 'tools', 'build-taptap.config.json');
const MAX_BYTES = 60 * 1024 * 1024;
const server = (opt('--server') || process.env.SURVIVE90_ONLINE_SERVER || '').trim();

function runCocosBuild() {
  const exe = process.env.COCOS_CREATOR || 'D:/Cocos/Creator/3.8.8/CocosCreator.exe';
  if (!existsSync(exe)) {
    console.error(`找不到 Cocos Creator：${exe}（可用环境变量 COCOS_CREATOR 指定）`);
    process.exit(1);
  }
  if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
  console.log(`[1/3] Cocos 构建 → build/${OUT_NAME}`);
  // Creator 命令行构建成功时退出码为 36
  const r = spawnSync(exe, ['--project', root, '--build', `configPath=${configPath}`], { stdio: 'inherit' });
  if (r.status !== 0 && r.status !== 36) {
    console.error(`Cocos 构建失败，退出码 ${r.status}`);
    process.exit(1);
  }
}

function patchIndexHtml() {
  const file = path.join(outDir, 'index.html');
  let html = readFileSync(file, 'utf8');
  if (!/<title>[\s\S]*?<\/title>/.test(html)) throw new Error('index.html 缺少 <title>');
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${TITLE}</title>`);
  html = html.replace(/<meta name="viewport"[\s\S]*?\/>/, (m) => {
    if (m.includes('viewport-fit=cover')) return m;
    return m.replace(/content="([^"]*)"/, (_, c) => `content="${c},viewport-fit=cover"`);
  });
  if (server) {
    const inject = `<script>window.__SURVIVE90_ONLINE_SERVER__ = ${JSON.stringify(server).replace(/</g, '\\u003c')};</script>`;
    html = html.replace(/<meta charset="utf-8">/, `<meta charset="utf-8">\n  ${inject}`);
  }
  writeFileSync(file, html, 'utf8');

  const cssFile = path.join(outDir, 'style.css');
  let css = readFileSync(cssFile, 'utf8');
  if (!css.includes('tap-h5-build')) {
    css +=
      '\n/* tap-h5-build: 全屏深色底、禁回弹/下拉刷新；顶部安全区由游戏内 HUD 读取 env(safe-area-inset-top) 处理 */\n' +
      'html, body { background-color: #060b1a; overscroll-behavior: none; touch-action: none; }\n';
    writeFileSync(cssFile, css, 'utf8');
  }
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    if (statSync(abs).isDirectory()) walk(abs, out);
    else out.push({ rel: path.relative(outDir, abs).split(path.sep).join('/'), abs, size: statSync(abs).size });
  }
  return out;
}

function verify(files) {
  const problems = [];
  const html = readFileSync(path.join(outDir, 'index.html'), 'utf8');
  if (!html.includes(`<title>${TITLE}</title>`)) problems.push('index.html 标题未写入');
  if (!html.includes('viewport-fit=cover')) problems.push('viewport 缺少 viewport-fit=cover');
  const total = files.reduce((s, f) => s + f.size, 0);
  if (total > MAX_BYTES) problems.push(`包体 ${(total / 1048576).toFixed(1)}MB 超过 60MB 上限`);
  const rels = new Set(files.map((f) => f.rel));
  const visible = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of visible.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const ref = m[1];
    if (/^(?:https?:)?\/\//.test(ref) || ref.startsWith('data:')) continue;
    if (ref.startsWith('/')) problems.push(`index.html 使用了绝对路径：${ref}`);
    else if (!rels.has(ref.replace(/^\.\//, ''))) problems.push(`index.html 引用的文件不存在：${ref}`);
  }
  return { problems, total };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// 最小 ZIP 写入：deflate 压缩、UTF-8 文件名，所有文件放在单层目录下（TapTap H5 包体规范）
function writeZip(outFile, entries) {
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const deflated = deflateRawSync(e.data, { level: 9 });
    const useDeflate = deflated.length < e.data.length;
    const body = useDeflate ? deflated : e.data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, body);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(e.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  writeFileSync(outFile, Buffer.concat([...parts, cdBuf, eocd]));
}

if (!args.includes('--skip-build')) runCocosBuild();
if (!existsSync(path.join(outDir, 'index.html'))) {
  console.error(`未找到 build/${OUT_NAME}/index.html，请先执行完整构建（去掉 --skip-build）`);
  process.exit(1);
}

console.log(`[2/3] 后处理 index.html（标题、安全区、联机服务器）`);
patchIndexHtml();

const files = walk(outDir);
const { problems, total } = verify(files);
console.log(`[3/3] 打包 build/${OUT_NAME}.zip`);
const entries = files.map((f) => ({ name: `${OUT_NAME}/${f.rel}`, data: readFileSync(f.abs) }));
writeZip(zipPath, entries);

const zipSize = statSync(zipPath).size;
console.log('');
console.log(`  目录：build/${OUT_NAME}/  （${files.length} 个文件，${(total / 1048576).toFixed(2)} MB）`);
console.log(`  ZIP ：build/${OUT_NAME}.zip  （${(zipSize / 1048576).toFixed(2)} MB，根目录 ${OUT_NAME}/index.html）`);
console.log(`  标题：${TITLE}   屏幕方向：竖屏（上传时 --screen-orientation 1）`);
console.log(`  联机服务器：${server ? `已注入 ${server}` : '未配置（离线版：单人、无尽、1v1 人机练习可玩；联机与排行榜不可用）'}`);
if (problems.length) {
  console.error('\n包体校验未通过：');
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log('  校验：通过（入口在根、资源全部相对路径、体积未超限）');
console.log('');
console.log('上传（需先安装并登录 @taptap/cli）：');
console.log(`  taptap-cli upload-h5-package build/${OUT_NAME}.zip --dev-id <developerId> --app-id <appId> --screen-orientation 1 --idempotency-key upload-h5-1 --yes --json`);
