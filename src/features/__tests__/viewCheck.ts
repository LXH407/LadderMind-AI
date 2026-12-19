/**
 * 语言视图检查（无测试框架）：FBD 布局 + IL 映射，由 compiler-check 一起跑。
 *
 * 口径：
 * - FBD 的「块数对得上」= 每个梯级的**单元素块数 == LD 元件数**（OR 汇合块是派生块，单独计数）；
 * - IL 的「逐行对应」= IL 行数（含标签）== 指令表按 POU 过滤后的行数。
 */
import type { LadderProject } from '../../types';
import { getPous } from '../../project/pous';
import { compileProject } from '../../compiler';
import { fbMotorRev } from '../../templates/fbMotorRev';
import { motorForwardReverse } from '../../templates/motorForwardReverse';
import { layoutFbd, measureLayout, type FbdBlock, type FbdRungLayout } from '../fbd/layout';
import { mapListingToIl } from '../il/ilMap';

export interface ViewAssertion {
  name: string;
  passed: boolean;
  detail: string;
}

function overlaps(a: FbdBlock, b: FbdBlock): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function countOverlaps(rungs: FbdRungLayout[]): number {
  let count = 0;
  rungs.forEach((rung) => {
    for (let i = 0; i < rung.blocks.length; i += 1) {
      for (let j = i + 1; j < rung.blocks.length; j += 1) {
        if (overlaps(rung.blocks[i], rung.blocks[j])) count += 1;
      }
    }
  });
  return count;
}

function layoutOf(project: LadderProject) {
  const pou = getPous(project)[0];
  return layoutFbd(pou.rungs, {
    project,
    formatAddress: (address) => address,
    nameOf: () => '',
  });
}

export function runViewChecks(): ViewAssertion[] {
  const assertions: ViewAssertion[] = [];
  const check = (name: string, passed: boolean, detail: string) => assertions.push({ name, passed, detail });

  /* ---- FBD：电机模板 ---- */
  const motor = motorForwardReverse.build();
  const motorLayout = layoutOf(motor);
  const motorParity = motorLayout.rungs.every((rung) => rung.elementBlocks === rung.elementCount);
  check(
    'FBD 电机模板：每梯级元件块数 = LD 元件数',
    motorParity,
    motorLayout.rungs.map((rung) => `${rung.order}:${rung.elementBlocks}/${rung.elementCount}`).join(' '),
  );
  check(
    'FBD 电机模板：并联组生成 OR 汇合块（3 个）',
    motorLayout.stats.junctions === 3 && motorLayout.stats.elementBlocks === motorLayout.stats.elements,
    `blocks=${motorLayout.stats.blocks} elements=${motorLayout.stats.elements} junctions=${motorLayout.stats.junctions}`,
  );
  check('FBD 电机模板：块矩形无重叠', countOverlaps(motorLayout.rungs) === 0, `overlaps=${countOverlaps(motorLayout.rungs)}`);
  check(
    'FBD 电机模板：无布局警告（无嵌套并联 / 支路内输出）',
    motorLayout.warnings.length === 0,
    motorLayout.warnings.join(' / ') || '无',
  );

  /* ---- FBD：多实例模板 ---- */
  const multi = fbMotorRev.build();
  const mainLayout = layoutOf(multi);
  const callBlock = mainLayout.rungs[0]?.blocks[0];
  check(
    'FBD 多实例：MAIN 梯级 1 为单个 CALL 块（带 6 个引脚）',
    callBlock?.kind === 'call' && callBlock.pins?.length === 6,
    `${callBlock?.kind}/${callBlock?.pins?.length ?? 0}`,
  );
  const fbPou = getPous(multi)[1];
  const fbLayout = layoutFbd(fbPou.rungs, { project: multi, formatAddress: (address) => address, nameOf: () => '' });
  check(
    'FBD 多实例：FB_MotorRev 每梯级元件块数 = LD 元件数',
    fbLayout.rungs.every((rung) => rung.elementBlocks === rung.elementCount),
    fbLayout.rungs.map((rung) => `${rung.order}:${rung.elementBlocks}/${rung.elementCount}`).join(' '),
  );
  check('FBD 多实例：块矩形无重叠', countOverlaps([...mainLayout.rungs, ...fbLayout.rungs]) === 0, `overlaps=${countOverlaps([...mainLayout.rungs, ...fbLayout.rungs])}`);

  /* ---- FBD：64 梯级布局耗时 ---- */
  const base = getPous(motor)[0];
  const bigRungs = Array.from({ length: 64 }, (_, index) => {
    const source = base.rungs[index % base.rungs.length];
    return {
      ...source,
      id: `perf-r${index}`,
      order: index + 1,
      elements: source.elements.map((element, elementIndex) => ({ ...element, id: `perf-r${index}-e${elementIndex}` })),
    };
  });
  const perf = measureLayout(bigRungs, { project: motor, formatAddress: (address) => address, nameOf: () => '' });
  check(
    'FBD 64 梯级布局 ≤ 300ms',
    perf.layoutMs <= 300,
    `${perf.layoutMs.toFixed(2)}ms / ${perf.layout.stats.blocks} 块 / 画布 ${perf.layout.width}×${perf.layout.height}`,
  );

  /* ---- IL：逐行对应 ---- */
  const motorCompile = compileProject(motor);
  let ilMismatch = 0;
  const ilDetail: string[] = [];
  getPous(motor).forEach((pou) => {
    const il = mapListingToIl(motorCompile.listing.lines, motor, pou.id);
    if (il.lines.length !== il.listingCount) ilMismatch += 1;
    ilDetail.push(`${pou.name}: ${il.lines.length}/${il.listingCount}`);
  });
  check('IL：每个 POU 的 IL 行数 = 指令表行数', ilMismatch === 0, ilDetail.join(' '));

  const multiCompile = compileProject(multi);
  const mainIl = mapListingToIl(multiCompile.listing.lines, multi, getPous(multi)[0].id);
  const cal = mainIl.lines.find((line) => line.mnemonic === 'CAL');
  check(
    'IL：CALL → CAL <fbType>, <instance>',
    Boolean(cal && cal.operands.includes('FB_MotorRev') && cal.operands.includes('motorA')),
    cal ? `${cal.mnemonic} ${cal.operands}` : '未找到 CALL 行',
  );
  const timerMember = mapListingToIl(motorCompile.listing.lines, motor, getPous(motor)[0].id).lines.find((line) =>
    line.operands.includes('.Q'),
  );
  check(
    'IL：定时器状态读取补 .Q 后缀',
    Boolean(timerMember),
    timerMember ? `${timerMember.mnemonic} ${timerMember.operands}` : '未找到',
  );
  const ldLines = mapListingToIl(motorCompile.listing.lines, motor, getPous(motor)[0].id).lines;
  check(
    'IL：LD / AND / OUT / JMPC 助记符映射',
    ldLines.some((line) => line.mnemonic === 'LD') &&
      ldLines.some((line) => line.mnemonic === 'AND') &&
      ldLines.some((line) => line.mnemonic === 'OUT') &&
      ldLines.some((line) => line.mnemonic === 'JMPC'),
    [...new Set(ldLines.map((line) => line.mnemonic))].join(','),
  );

  return assertions;
}
