// ビルド：src/ を1つの app.js にまとめ、public/ と一緒に dist/ へ出力する。
// Web版（GitHub Pages）と Windows版（Electron）は同じ dist/ を使う。
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const serve = process.argv.includes('--serve');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(path.join(root, 'public'), dist, { recursive: true });

const opts = {
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  format: 'iife', // file:// でも動くようにモジュールではなく通常のスクリプトにする
  target: ['es2020'],
  outfile: path.join(dist, 'app.js'),
  minify: !serve,
  sourcemap: serve,
  legalComments: 'none',
};

if (serve) {
  const ctx = await esbuild.context(opts);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: dist, port: 8080 });
  console.log(`http://localhost:${port}/`);
} else {
  await esbuild.build(opts);
  console.log('built → dist/');
}
