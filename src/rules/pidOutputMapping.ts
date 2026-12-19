/**
 * 规则 11：PID 输出未映射 / 参数越界
 *
 * 只做确定性检查（不猜测工艺意图）：
 * - 输出限幅必须 outMin < outMax，整定参数必须有限且非负，采样时间在合法区间；
 * - MV 必须写 QW / MW（IW 是只读模拟量输入，写不进去）；
 * - MV 被写入却没有任何其它元件读取 / 比较时，提示「未映射到工艺量或输出」。
 */
import type { LadderProject, RuleDefinition, RuleIssue } from '../types';
import { parseWordOperand } from '../utils/address';
import { makeIssue } from './helpers';

/** 收集除 PID 自身字段外、被其它元件引用的地址 */
function collectReferencedAddresses(project: LadderProject): Set<string> {
  const referenced = new Set<string>();
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind !== 'PID' && element.address) referenced.add(element.address.toUpperCase());
      if (element.compare) {
        referenced.add(element.compare.left.trim().toUpperCase());
        referenced.add(element.compare.right.trim().toUpperCase());
      }
      if (element.math) {
        referenced.add(element.math.dst.trim().toUpperCase());
        referenced.add(element.math.a.trim().toUpperCase());
        referenced.add(element.math.b.trim().toUpperCase());
      }
      if (element.counter?.reset) referenced.add(element.counter.reset.toUpperCase());
      if (element.resetInput) referenced.add(element.resetInput.toUpperCase());
    });
  });
  return referenced;
}

export const pidOutputMappingRule: RuleDefinition = {
  id: 'pid-output-mapping',
  name: 'PID 输出未映射 / 越界',
  severity: 'warning',
  description:
    'PID 的输出限幅非法、MV 写到只读 IW，或 MV 写入后没有任何比较 / 输出引用时，PID 即使收敛也不会影响被控对象，现场表现为「调了没反应」。',
  check(context): RuleIssue[] {
    const issues: RuleIssue[] = [];
    const referenced = collectReferencedAddresses(context.project);

    context.project.rungs.forEach((rung) => {
      rung.elements.forEach((element) => {
        if (element.kind !== 'PID') return;
        const spec = element.pid;
        if (!spec) {
          issues.push(
            makeIssue(
              {
                rule: pidOutputMappingRule,
                targetId: `${element.id}:missing`,
                title: `${element.address} 缺少 PID 参数`,
                message: `梯级 ${rung.order} 的 PID ${element.address} 没有整定参数，编译会按默认值运行，现场无法复现调试结果。`,
                suggestion: '在 PID 属性面板补齐 Kp / Ki / Kd、采样时间、输出上下限与 PV/SP/MV。',
                rung,
                element,
                address: element.address,
                addresses: [element.address],
                elementIds: [element.id],
              },
              context,
            ),
          );
          return;
        }

        const paramsValid =
          Number.isFinite(spec.kp) &&
          spec.kp >= 0 &&
          Number.isFinite(spec.ki) &&
          spec.ki >= 0 &&
          Number.isFinite(spec.kd) &&
          spec.kd >= 0 &&
          Number.isFinite(spec.sampleMs) &&
          spec.sampleMs >= 10 &&
          spec.sampleMs <= 60000;
        if (!paramsValid) {
          issues.push(
            makeIssue(
              {
                rule: pidOutputMappingRule,
                targetId: `${element.id}:params`,
                title: `${element.address} 整定参数越界`,
                message: `梯级 ${rung.order} 的 PID ${element.address} 参数为 Kp=${spec.kp} / Ki=${spec.ki} / Kd=${spec.kd} / Ts=${spec.sampleMs}ms，期望非负且采样时间 10 ~ 60000ms。`,
                suggestion: '修正为现场整定后的非负参数，采样时间建议 100 ~ 1000ms。',
                rung,
                element,
                address: element.address,
                addresses: [element.address],
                elementIds: [element.id],
              },
              context,
            ),
          );
        }

        if (!(spec.outMin < spec.outMax)) {
          issues.push(
            makeIssue(
              {
                rule: pidOutputMappingRule,
                targetId: `${element.id}:limits`,
                title: `${element.address} 输出限幅非法`,
                message: `梯级 ${rung.order} 的 PID ${element.address} 输出限幅为 [${spec.outMin}, ${spec.outMax}]，下限必须小于上限，否则 MV 会一直钳在边界。`,
                suggestion: '把输出下限设为 0、上限设为 100（对应 0 ~ 100% 执行器行程），或按执行器量程设置。',
                rung,
                element,
                address: element.address,
                addresses: [element.address],
                elementIds: [element.id],
              },
              context,
            ),
          );
        }

        const mv = parseWordOperand(spec.mv);
        if (!mv || mv.kind !== 'word' || (mv.area !== 'QW' && mv.area !== 'MW')) {
          issues.push(
            makeIssue(
              {
                rule: pidOutputMappingRule,
                targetId: `${element.id}:mv`,
                title: `${element.address} 输出 MV 不可写`,
                message: `梯级 ${rung.order} 的 PID ${element.address} 把 MV 写到「${spec.mv}」，期望 QW 或 MW 字地址；IW 是只读模拟量输入，写入会被忽略。`,
                suggestion: '把 MV 改为 QW0（模拟量输出）或 MW0（内部中间字），再由比较 / 运算块驱动执行器。',
                rung,
                element,
                address: spec.mv,
                addresses: [element.address, spec.mv],
                elementIds: [element.id],
              },
              context,
            ),
          );
        } else {
          const canonical = `${mv.area}${mv.index ?? 0}`.toUpperCase();
          if (!referenced.has(canonical)) {
            issues.push(
              makeIssue(
                {
                  rule: pidOutputMappingRule,
                  targetId: `${element.id}:unmapped`,
                  title: `${element.address} 输出 ${canonical} 未映射`,
                  message: `梯级 ${rung.order} 的 PID ${element.address} 把 MV 写入 ${canonical}，但全项目没有任何比较触点 / 运算块 / 线圈引用它：PID 调得再好也不会作用到执行器。`,
                  suggestion: `增加一条比较触点（如 ${canonical} > 0）驱动加热 / 调速输出线圈，或把 MV 接到已映射的输出字。`,
                  rung,
                  element,
                  address: canonical,
                  addresses: [element.address, canonical],
                  elementIds: [element.id],
                },
                context,
              ),
            );
          }
        }
      });
    });

    return issues;
  },
};
