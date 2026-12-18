/**
 * 根因判定：纯函数，无随机、无网络、无模型、无时间依赖（F-05 / A5）。
 * 四项检查逐项给分：类别 10 / 地址 15 / 梯级 10 / 触发条件 5。
 */
import type { FaultInstance, JudgeCheck, JudgeResult, RootCauseHypothesis } from '../types/faults';

const POINTS = { category: 10, address: 15, rung: 10, trigger: 5 } as const;

function normalizeAddress(text: string): string {
  return (text ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

export function judgeRootCause(
  instance: FaultInstance,
  hypothesis: RootCauseHypothesis,
  attempt: number,
): JudgeResult {
  const key = instance.answerKey;
  const checks: JudgeCheck[] = [];

  const categoryAccepted = [
    key.category,
    ...(key.acceptAliases ?? []),
  ].includes(String(hypothesis.category));
  checks.push({
    key: 'category',
    ok: categoryAccepted,
    expected: key.category,
    got: String(hypothesis.category),
    points: categoryAccepted ? POINTS.category : 0,
  });

  const gotAddress = normalizeAddress(hypothesis.address);
  const addressPool = [key.address, ...(key.acceptAddresses ?? [])].map(normalizeAddress);
  const addressOk = gotAddress.length > 0 && addressPool.includes(gotAddress);
  checks.push({
    key: 'address',
    ok: addressOk,
    expected: key.address,
    got: gotAddress || '（空）',
    points: addressOk ? POINTS.address : 0,
  });

  const rungPool = [key.rungId, ...(key.acceptRungIds ?? [])].filter(Boolean);
  const rungOk = Boolean(hypothesis.rungId) && rungPool.includes(String(hypothesis.rungId));
  checks.push({
    key: 'rung',
    ok: rungOk,
    expected: key.rungId,
    got: hypothesis.rungId ?? '（未填）',
    points: rungOk ? POINTS.rung : 0,
  });

  const narrative = hypothesis.narrative ?? '';
  const hitKeyword = (key.triggerKeywords ?? []).find((keyword) => keyword && narrative.includes(keyword));
  checks.push({
    key: 'trigger',
    ok: Boolean(hitKeyword),
    expected: (key.triggerKeywords ?? []).slice(0, 2).join(' / '),
    got: hitKeyword ?? '未命中触发条件描述',
    points: hitKeyword ? POINTS.trigger : 0,
  });

  const points = checks.reduce((sum, check) => sum + check.points, 0);
  const accuracy = points / 40;
  let verdict: JudgeResult['verdict'] = 'wrong';
  if (points >= 30 && addressOk) verdict = 'correct';
  else if (points >= 10 && points <= 29) verdict = 'partial';

  return {
    verdict,
    checks,
    accuracy,
    points,
    attempt,
    // 用假设自身的提交时间，保证同一假设重复判定结果完全一致（A5）
    judgedAt: hypothesis.at,
  };
}

/** 判定卡只展示缺失维度，不展示答案原文 */
export function missingDimensions(result: JudgeResult): string[] {
  return result.checks
    .filter((check) => !check.ok)
    .map((check) => {
      switch (check.key) {
        case 'category':
          return '故障类别还没对上';
        case 'address':
          return '目标地址还没对上';
        case 'rung':
          return '涉及的梯级还没对上';
        default:
          return '触发条件的描述还不够具体';
      }
    });
}
