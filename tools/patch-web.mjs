// 构建后处理：把 web-mobile 产物的页面标题改为「末刻 · LAST TICK」，并注入 favicon。
// 背景：Cocos 构建出的 index.html 标题是引擎默认值，公网部署时标签页/分享卡片会露出 demo 感。
// 用法：node tools/patch-web.mjs [dir...]（缺省同时处理 build/web-mobile 与 static/web-mobile）
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TITLE = '末刻 · LAST TICK';
const dirs = process.argv.length > 2 ? process.argv.slice(2) : ['build/web-mobile', 'static/web-mobile'];
const faviconSrc = path.join(root, 'tools', 'web', 'favicon.png');

for (const dir of dirs) {
  const htmlPath = path.join(root, dir, 'index.html');
  if (!existsSync(htmlPath)) {
    console.log(`跳过 ${dir}（无 index.html）`);
    continue;
  }
  copyFileSync(faviconSrc, path.join(root, dir, 'favicon.png'));
  let html = readFileSync(htmlPath, 'utf8');
  if (/<title>[\s\S]*?<\/title>/.test(html)) {
    html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${TITLE}</title>`);
  } else {
    html = html.replace('<head>', `<head>\n  <title>${TITLE}</title>`);
  }
  if (!html.includes('rel="icon"')) {
    html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <link rel="icon" type="image/png" href="favicon.png">');
  }
  writeFileSync(htmlPath, html);
  console.log(`已处理 ${dir}:title=${TITLE},favicon 已注入`);
}
