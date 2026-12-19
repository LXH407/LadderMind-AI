/**
 * ST / LD 等价性对拍报告：同一逻辑两种语言实现，逐扫描比较 Q0.0 / Q0.1 / Q0.2。
 * 用法：node scripts/st-equivalence.mjs
 */
import { compileProject } from '..';
import { prepareProgram } from '../../engine/vm';
import { buildFbConveyorLdProject, buildFbConveyorStProject } from '../../templates/fbConveyor';
import { runScans } from './st.test';

export interface EquivalenceRow {
  scan: number;
  start: boolean;
  stop: boolean;
  jam: boolean;
  reset: boolean;
  st: string;
  ld: string;
  same: boolean;
}

export interface EquivalenceReport {
  ok: boolean;
  stInstr: number;
  ldInstr: number;
  fingerprintSt: string;
  fingerprintLd: string;
  rows: EquivalenceRow[];
  mismatches: number;
}

export function runStEquivalence(): EquivalenceReport {
  const stProject = buildFbConveyorStProject();
  const ldProject = buildFbConveyorLdProject();
  const stCompiled = compileProject(stProject);
  const ldCompiled = compileProject(ldProject);
  const stProgram = prepareProgram(stCompiled);
  const ldProgram = prepareProgram(ldCompiled);
  if (!stProgram || !ldProgram) {
    throw new Error('ST / LD 模板编译失败');
  }
  const scans: boolean[][] = [];
  for (let index = 0; index < 30; index += 1) scans.push([false, false, false, false]);
  scans[0] = [true, false, false, false];
  scans[1] = [true, false, false, false];
  for (let index = 2; index <= 24; index += 1) scans[index] = [false, true, false, false];
  scans[12] = [false, true, true, false];
  scans[20] = [false, true, true, true];
  const stHistory = runScans(stProgram, scans).history;
  const ldHistory = runScans(ldProgram, scans).history;
  const rows: EquivalenceRow[] = [];
  let mismatches = 0;
  for (let index = 0; index < stHistory.length; index += 1) {
    const stOut = stHistory[index].outputs.slice(0, 3).map((value) => (value ? 1 : 0)).join('');
    const ldOut = ldHistory[index].outputs.slice(0, 3).map((value) => (value ? 1 : 0)).join('');
    const same = stOut === ldOut;
    if (!same) mismatches += 1;
    const scan = index === 0 ? [false, false, false, false] : scans[index - 1];
    rows.push({
      scan: index,
      start: Boolean(scan[0]),
      stop: Boolean(scan[1]),
      jam: Boolean(scan[2]),
      reset: Boolean(scan[3]),
      st: stOut,
      ld: ldOut,
      same,
    });
  }
  return {
    ok: mismatches === 0,
    stInstr: stCompiled.stats.instrCount,
    ldInstr: ldCompiled.stats.instrCount,
    fingerprintSt: stCompiled.fingerprint,
    fingerprintLd: ldCompiled.fingerprint,
    rows,
    mismatches,
  };
}

export function printStEquivalence(report: EquivalenceReport = runStEquivalence()): void {
  console.log('LadderMind AI · ST / LD 等价性对拍');
  console.log(`ST 模板指令 ${report.stInstr} · LD 模板指令 ${report.ldInstr}`);
  console.log(`ST 指纹 ${report.fingerprintSt}`);
  console.log(`LD 指纹 ${report.fingerprintLd}`);
  console.log('');
  console.log('扫描  X0启动 X1停止 X2故障 X3复位   ST(Q0.0Q0.1Q0.2)  LD(Q0.0Q0.1Q0.2)  一致');
  for (const row of report.rows) {
    console.log(
      `${String(row.scan).padStart(3)}   ${row.start ? '1' : '0'}      ${row.stop ? '1' : '0'}      ${row.jam ? '1' : '0'}      ${row.reset ? '1' : '0'}       ${row.st}                 ${row.ld}                 ${row.same ? 'YES' : 'NO'}`,
    );
  }
  console.log('');
  console.log(report.ok ? `结论：${report.rows.length} 个扫描输出全部一致（0 差异）` : `结论：发现 ${report.mismatches} 处差异`);
}

if (process.argv[1] && process.argv[1].endsWith('st-equivalence.ts')) {
  printStEquivalence();
}
