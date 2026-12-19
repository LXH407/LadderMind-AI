/**
 * 规则 12：定时器类型与用途不匹配
 *
 * 确定性检查：
 * - TOF / TP / TONR 的完成位在「驱动梯级之前」被触点读取：读到的是上一扫描或未初始化值，
 *   典型误用是把 TOF 当 TON 用（期望「接通延时」，却提前读了 Q）；
 * - TP 脉宽小于一个扫描步长（100ms），脉冲会被扫描周期吞掉；
 * - TONR 没有复位输入，保持型定时器到达后无法清零（与编译警告 W3014 对应）。
 */
import type { RuleDefinition, RuleIssue } from '../types';
import { makeIssue } from './helpers';

const STEP_MS = 100;

export const timerTypeMismatchRule: RuleDefinition = {
  id: 'timer-type-mismatch',
  name: '定时器类型与用途不匹配',
  severity: 'warning',
  description:
    'TOF / TP / TONR 与 TON 的完成位语义不同；在驱动梯级之前读取完成位、TP 脉宽小于扫描步长、TONR 缺少复位，都会让延时行为与预期不符。',
  check(context): RuleIssue[] {
    const issues: RuleIssue[] = [];

    context.project.rungs.forEach((driverRung) => {
      driverRung.elements.forEach((element) => {
        if (
          element.kind !== 'TOF' &&
          element.kind !== 'TP' &&
          element.kind !== 'TONR'
        ) {
          return;
        }
        const address = element.address.toUpperCase();

        // 触点读取位置：早于驱动梯级 = 读到上一扫描 / 未定义值
        const earlierReaders: Array<{ rungOrder: number; elementId: string }> = [];
        context.project.rungs.forEach((rung) => {
          rung.elements.forEach((candidate) => {
            if (candidate.kind !== 'NO' && candidate.kind !== 'NC' && candidate.kind !== 'CMP') return;
            const reads =
              candidate.kind === 'CMP'
                ? candidate.compare?.left.trim().toUpperCase() === address ||
                  candidate.compare?.right.trim().toUpperCase() === address
                : candidate.address.toUpperCase() === address;
            if (reads && rung.order < driverRung.order) {
              earlierReaders.push({ rungOrder: rung.order, elementId: candidate.id });
            }
          });
        });

        if (earlierReaders.length > 0) {
          const rows = earlierReaders.map((reader) => reader.rungOrder).join('、');
          issues.push(
            makeIssue(
              {
                rule: timerTypeMismatchRule,
                targetId: `${element.id}:early-read`,
                title: `${element.address}（${element.kind}）完成位在驱动前被读取`,
                message: `梯级 ${driverRung.order} 的 ${element.kind} ${element.address} 在第 ${rows} 梯级就已经被触点读取。${element.kind} 的 Q 在该梯级执行前还是上一扫描值（首次扫描为 0），容易把 ${element.kind} 当成 TON 使用，导致延时逻辑错一拍或完全不动作。`,
                suggestion: `把读取 ${element.address} 的触点移到驱动梯级之后；若本意是「接通延时」，请把元件类型改为 TON；若确实要提前判断，请改用独立的中间标志位。`,
                rung: driverRung,
                element,
                address: element.address,
                addresses: [element.address],
                elementIds: [element.id, ...earlierReaders.map((reader) => reader.elementId)],
              },
              context,
            ),
          );
        }

        if (element.kind === 'TP' && (element.presetMs ?? 0) < STEP_MS) {
          issues.push(
            makeIssue(
              {
                rule: timerTypeMismatchRule,
                targetId: `${element.id}:pulse`,
                title: `${element.address} 脉冲宽度小于扫描步长`,
                message: `梯级 ${driverRung.order} 的 TP ${element.address} 脉宽为 ${element.presetMs ?? 0}ms，小于 ${STEP_MS}ms 扫描步长：输出可能只在一个扫描内出现，外观上像「没动作」。`,
                suggestion: `把 TP 预设时间设为 ≥ ${STEP_MS}ms（建议 ≥ 300ms），或用 SET/RESET 自己构造脉冲。`,
                rung: driverRung,
                element,
                address: element.address,
                addresses: [element.address],
                elementIds: [element.id],
              },
              context,
            ),
          );
        }

        if (element.kind === 'TONR' && !(element.resetInput ?? '').trim()) {
          issues.push(
            makeIssue(
              {
                rule: timerTypeMismatchRule,
                targetId: `${element.id}:reset`,
                title: `${element.address}（TONR）缺少复位`,
                message: `梯级 ${driverRung.order} 的 TONR ${element.address} 没有复位输入：累计到预设值后保持 Q=1，只有重新上电才会清零，下一批次无法重新计时。`,
                suggestion: `在属性面板为 ${element.address} 指定复位位（如 M0.1），并增加一条「批次结束 → 置位复位位」的梯级。`,
                rung: driverRung,
                element,
                address: element.address,
                addresses: [element.address],
                elementIds: [element.id],
              },
              context,
            ),
          );
        }
      });
    });

    return issues;
  },
};
