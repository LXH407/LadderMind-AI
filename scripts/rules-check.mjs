/**
 * 规则检查入口：用 esbuild 打包 src/rules/__tests__/rulesCheck.ts 后直接运行。
 * 用法：npm run rules:check
 * 退出码：0 = 全部断言通过；1 = 有断言失败（同时打印失败明细）。
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'node_modules', '.cache');
const outfile = path.join(outDir, 'laddermind-rules-check.mjs');

mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/rules/__tests__/rulesCheck.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  logLevel: 'silent',
});

const moduleUrl = `${pathToFileURL(outfile).href}?t=${Date.now()}`;
const { runRuleChecks } = await import(moduleUrl);
const result = runRuleChecks();

console.log(result.log);
writeFileSync(path.join(root, 'docs/rules-report.md'), result.report, 'utf8');
console.log('\n已写入 docs/rules-report.md');

process.exit(result.ok ? 0 : 1);
