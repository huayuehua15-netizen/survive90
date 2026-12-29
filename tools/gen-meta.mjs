import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = join(ROOT, 'assets');
const SCENE_UUID = '9a6c2e40-3b7d-4c58-8e21-6f4a0d9b7c33';

function uuidFor(tag) {
  const h = createHash('md5').update('douyin-game:' + tag).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function compressUuid(uuid) {
  const hex = uuid.replace(/-/g, '');
  let out = hex.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const h0 = parseInt(hex[i], 16);
    const h1 = parseInt(hex[i + 1], 16);
    const h2 = parseInt(hex[i + 2], 16);
    out += B64[(h0 << 2) | (h1 >> 2)] + B64[((h1 & 3) << 4) | h2];
  }
  return out;
}

function rel(p) {
  return relative(ROOT, p).replace(/\\/g, '/');
}

function writeMeta(assetPath, data) {
  const metaPath = assetPath + '.meta';
  if (existsSync(metaPath)) return false;
  writeFileSync(metaPath, JSON.stringify(data, null, 2) + '\n');
  return true;
}

let count = 0;

function walk(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.meta')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (writeMeta(p, {
        ver: '1.0.1',
        importer: 'directory',
        imported: true,
        uuid: uuidFor('dir:' + rel(p)),
        files: [],
        subMetas: {},
        userData: {},
      })) count++;
      walk(p);
    } else if (name.endsWith('.ts')) {
      if (writeMeta(p, {
        ver: '4.0.23',
        importer: 'typescript',
        imported: true,
        uuid: uuidFor('ts:' + rel(p)),
        files: [],
        subMetas: {},
        userData: {},
      })) count++;
    } else if (name.endsWith('.scene')) {
      if (writeMeta(p, {
        ver: '1.1.39',
        importer: 'scene',
        imported: true,
        uuid: rel(p) === 'assets/scenes/Game.scene' ? SCENE_UUID : uuidFor('scene:' + rel(p)),
        files: ['.json'],
        subMetas: {},
        userData: {},
      })) count++;
    } else if (name.endsWith('.mp3') || name.endsWith('.wav') || name.endsWith('.ogg')) {
      const ext = name.slice(name.lastIndexOf('.'));
      if (writeMeta(p, {
        ver: '1.1.5',
        importer: 'audio-clip',
        imported: true,
        uuid: uuidFor('audio:' + rel(p)),
        files: ['.json', ext],
        subMetas: {},
        userData: { downloadMode: 0 },
      })) count++;
    }
  }
}

walk(ASSETS);
console.log(`wrote ${count} meta files`);
const rootTs = uuidFor('ts:assets/scripts/view/GameRoot.ts');
console.log('GameRoot.ts uuid:', rootTs);
console.log('GameRoot.ts compressed:', compressUuid(rootTs));