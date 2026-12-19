/**
 * 旧数据兼容性检查入口：esbuild 打包 src/project/__tests__/compatCheck.ts 后运行。
 * 用法：npm run compat:check
 * 退出码：0 = 全部断言通过；1 = 有断言失败。
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'node_modules', '.cache');
const outfile = path.join(outDir, 'laddermind-compat-check.mjs');

mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/project/__tests__/compatCheck.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  logLevel: 'silent',
});

const moduleUrl = `${pathToFileURL(outfile).href}?t=${Date.now()}`;
const { runCompatChecks } = await import(moduleUrl);
const result = runCompatChecks();

console.log(result.log);
writeFileSync(path.join(root, 'docs/compat-report.md'), result.report, 'utf8');
console.log('\n已写入 docs/compat-report.md');

process.exit(result.ok ? 0 : 1);
