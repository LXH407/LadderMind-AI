/**
 * 编译前端检查入口：用 esbuild 打包 src/compiler/__tests__/compile.test.ts 后直接运行。
 * 用法（不写入 package.json，避免与其他改动冲突）：
 *   node scripts/compiler-check.mjs
 * 退出码：0 = 全部断言通过；1 = 有断言失败。
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'node_modules', '.cache');
const outfile = path.join(outDir, 'laddermind-compiler-check.mjs');

mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/compiler/__tests__/compile.test.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  logLevel: 'silent',
});

const moduleUrl = `${pathToFileURL(outfile).href}?t=${Date.now()}`;
const { runCompileChecks } = await import(moduleUrl);
const result = runCompileChecks();

console.log(result.log);

process.exit(result.ok ? 0 : 1);
