import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const out = path.resolve('dev/out/trace.mjs');
mkdirSync(path.dirname(out), { recursive: true });
await build({
  entryPoints: ['dev/trace.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  logLevel: 'error',
});
await import(pathToFileURL(out).href + '?t=' + Date.now());