/**
 * VM 影子对拍入口：用 esbuild 打包 `src/engine/__tests__/shadowCompare.ts` 后直接运行。
 * 用法（刻意不写进 package.json，避免与现有脚本冲突）：
 *   node scripts/shadow-compare.mjs
 * 产物：docs/vm-shadow-report.md；退出码 0 = 零偏差，1 = 有需要排查的偏差。
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'node_modules', '.cache');
const outfile = path.join(outDir, 'laddermind-shadow-compare.mjs');

mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/engine/__tests__/shadowCompare.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  logLevel: 'silent',
});

const moduleUrl = `${pathToFileURL(outfile).href}?t=${Date.now()}`;
const { runShadowCompare } = await import(moduleUrl);
const result = runShadowCompare();

console.log(result.log);
writeFileSync(path.join(root, 'docs/vm-shadow-report.md'), result.report, 'utf8');
console.log('\n已写入 docs/vm-shadow-report.md');

process.exit(result.ok ? 0 : 1);
