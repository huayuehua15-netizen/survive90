import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = path.join(root, 'tests');
const outDir = path.join(root, 'temp', 'test-dist');
mkdirSync(outDir, { recursive: true });

const files = readdirSync(testsDir).filter((f) => f.endsWith('.test.ts')).sort();
const built = [];
for (const f of files) {
  const outfile = path.join(outDir, f.replace(/\.ts$/, '.mjs'));
  await build({
    entryPoints: [path.join(testsDir, f)],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    external: ['ws'],
    logLevel: 'warning',
  });
  built.push(outfile);
}

const r = spawnSync(process.execPath, ['--test', ...built], { stdio: 'inherit', cwd: root });
process.exit(r.status ?? 1);
