/**
 * ST / LD 等价性对拍入口：用 esbuild 打包后运行同一输入序列，逐扫描比较输出。
 * 用法：node scripts/st-equivalence.mjs
 * 退出码：0 = 全部一致；1 = 存在差异或编译失败。
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'node_modules', '.cache');
const outfile = path.join(outDir, 'laddermind-st-equivalence.mjs');
mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/compiler/__tests__/st-equivalence.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  logLevel: 'silent',
});

const moduleUrl = `${pathToFileURL(outfile).href}?t=${Date.now()}`;
const { runStEquivalence, printStEquivalence } = await import(moduleUrl);
const report = runStEquivalence();
printStEquivalence(report);
process.exit(report.ok ? 0 : 1);
