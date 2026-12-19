import { useEffect, useState } from 'react';
import type { LadderProject } from '../types';
import { runRules } from '../rules';

interface RuleSummary {
  count: number;
  hasError: boolean;
  checking: boolean;
}

/**
 * 编辑期规则检查：300ms 防抖，避免每次按键都跑一遍规则。
 * 规则全量检查实测 < 1ms（64 梯级 × 16 元件），不会阻塞输入。
 */
export function useRuleSummary(project: LadderProject, delayMs = 300): RuleSummary {
  const [summary, setSummary] = useState<Omit<RuleSummary, 'checking'>>({ count: 0, hasError: false });
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    setChecking(true);
    const timer = window.setTimeout(() => {
      const issues = runRules(project);
      setSummary({
        count: issues.length,
        hasError: issues.some((issue) => issue.severity === 'error'),
      });
      setChecking(false);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [project, delayMs]);

  return { ...summary, checking };
}
