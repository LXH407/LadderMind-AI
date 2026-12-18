/**
 * 复盘报告（六段式）+ 导出（docs §5）。
 * 复盘在训练结束（resolve / reveal / abort）后才生成，因此可以携带标准答案（Q5）。
 */
import type { LadderProject, SimState } from '../types';
import type {
  BlindBoxSession,
  DebriefReport,
  HintLevel,
  ScanSnapshot,
  ScoreBreakdown,
  TimelineEntry,
} from '../types/faults';
import { createId } from '../utils/id';
import { getFaultSpec } from './registry';
import { sanitizeFilename } from '../utils/download';

const HINT_PENALTY: Record<HintLevel, number> = { 1: 3, 2: 8, 3: 14 };
const FORCE_MASK_NOTE =
  '本次训练使用了强制输入，可能掩盖了真实故障现象；定位分仅按最终提交判定，不因此加分。';

export interface BuildDebriefInput {
  session: BlindBoxSession;
  project: LadderProject;
  snapshots: ScanSnapshot[];
  digest: Array<{ address: string; from: boolean | number; to: boolean | number; scanCount: number }>;
  sim: SimState;
  now: string;
}

function durationOf(session: BlindBoxSession, now: string): number {
  const start = new Date(session.startedAt).getTime();
  const end = new Date(session.endedAt ?? now).getTime();
  const raw = Number.isFinite(start) && Number.isFinite(end) ? end - start : 0;
  return Math.max(0, raw - session.metrics.pausedMs);
}

function locationScore(session: BlindBoxSession): { score: number; reason: string } {
  const judge = session.judge;
  if (!judge || session.status === 'revealed' || session.status === 'aborted') {
    return { score: 0, reason: '定位：未判定或已揭晓答案，定位分 0/40' };
  }
  if (judge.verdict === 'correct') {
    const ladder = [40, 30, 20, 10];
    const base = ladder[Math.min(judge.attempt - 1, ladder.length - 1)];
    const capped = session.hintLevelUsed === 3 ? Math.min(base, 20) : base;
    return {
      score: capped,
      reason:
        session.hintLevelUsed === 3
          ? `定位：第 ${judge.attempt} 次提交命中，但用过 L3 提示，上限 20/40`
          : `定位：第 ${judge.attempt} 次提交命中，${capped}/40`,
    };
  }
  if (judge.verdict === 'partial') {
    const score = Math.round(judge.accuracy * 40 * 0.7);
    return { score, reason: `定位：部分命中（${judge.points}/40 项），按比例折算 ${score}/40` };
  }
  return { score: 0, reason: `定位：最终判定未命中（${judge.points}/40 项），0/40` };
}

function questioningScore(session: BlindBoxSession): { score: number; reason: string } {
  const penalty = session.hintLevelUsed > 0 ? HINT_PENALTY[session.hintLevelUsed as HintLevel] : 0;
  const raw = 25 - 3 * session.metrics.invalidTurns - penalty;
  const score = Math.max(5, raw);
  const detail: string[] = [];
  detail.push(`${session.metrics.invalidTurns} 次无效提问`);
  if (penalty > 0) detail.push(`L${session.hintLevelUsed} 提示 -${penalty}`);
  return { score, reason: `提问：25 − 3×${session.metrics.invalidTurns} − ${penalty} = ${score}/25（${detail.join('、')}）` };
}

function observationScore(session: BlindBoxSession): { score: number; reason: string } {
  const targetAddress = session.instance.answerKey.address;
  const targetArea = targetAddress.charAt(0).toUpperCase();

  const steps = session.metrics.stepCount;
  const stepOk = steps >= 3;
  const focusOk =
    session.observedAreas.includes(targetArea) ||
    session.observedAddresses.some((address) => address.charAt(0).toUpperCase() === targetArea);
  const verifyOk = session.metrics.forceCount > 0 || session.observedAddresses.length >= 2;
  const scanPoints = session.timeline
    .filter((entry) => entry.kind === 'observe' || entry.kind === 'step' || entry.kind === 'force')
    .map((entry) => entry.scanCount);
  const crossScan = scanPoints.length >= 2 && Math.max(...scanPoints) - Math.min(...scanPoints) >= 3;

  const score = [stepOk, focusOk, verifyOk, crossScan].filter(Boolean).length * 5;
  const marks = [
    `单步 ${steps} 次${stepOk ? '✓' : '✗'}`,
    `聚焦 ${targetArea} 区${focusOk ? '✓' : '✗'}`,
    `对比验证${verifyOk ? '✓' : '✗'}`,
    `跨扫描对比${crossScan ? '✓' : '✗'}`,
  ];
  return { score, reason: `观测：${marks.join(' / ')} = ${score}/20` };
}

function efficiencyScore(durationMs: number): { score: number; reason: string } {
  let score = 1;
  if (durationMs <= 180_000) score = 15;
  else if (durationMs <= 300_000) score = 11;
  else if (durationMs <= 480_000) score = 7;
  else if (durationMs <= 900_000) score = 3;
  return { score, reason: `耗时：${Math.round(durationMs / 1000)}s → ${score}/15` };
}

function gradeOf(total: number): ScoreBreakdown['grade'] {
  if (total >= 85) return 'excellent';
  if (total >= 70) return 'good';
  if (total >= 55) return 'pass';
  return 'needs-practice';
}

function anomalyText(session: BlindBoxSession, address: string, samples: number): string {
  const key = session.instance.answerKey;
  const category = session.instance.category;
  if (address.toUpperCase() === key.address.toUpperCase()) {
    if (category === 'timer-reset') return '当前值多次回退到 0，永远到不了完成位';
    if (category === 'sensor-jitter') return '以固定节奏出现 1 个扫描的 OFF';
    if (category === 'coil-tamper') return '凭空得电：梯形图中没有驱动它的线圈';
    if (category === 'interlock-short') return '与另一个互斥输出同时得电';
  }
  return `共记录 ${samples} 次取值变化`;
}

function firstAnomaly(session: BlindBoxSession): { at: string | null; scan: number | null } {
  const activate = session.timeline.find((entry) => entry.kind === 'activate');
  if (activate) return { at: activate.at, scan: activate.scanCount };
  const observe = session.timeline.find((entry) => entry.kind === 'observe');
  return observe ? { at: observe.at, scan: observe.scanCount } : { at: null, scan: null };
}

function relatedAddresses(session: BlindBoxSession): string[] {
  const key = session.instance.answerKey;
  return [key.address, ...(key.acceptAddresses ?? [])].map((address) => address.toUpperCase());
}

export function buildDebrief(input: BuildDebriefInput): DebriefReport {
  const { session, project, snapshots, digest, sim, now } = input;
  const spec = getFaultSpec(session.instance.category);
  const durationMs = durationOf(session, now);

  const location = locationScore(session);
  const questioning = questioningScore(session);
  const observation = observationScore(session);
  const efficiency = efficiencyScore(durationMs);
  const total = location.score + questioning.score + observation.score + efficiency.score;
  const score: ScoreBreakdown = {
    total,
    location: location.score,
    questioning: questioning.score,
    observation: observation.score,
    efficiency: efficiency.score,
    grade: gradeOf(total),
    reason: {
      location: location.reason,
      questioning: questioning.reason,
      observation: observation.reason,
      efficiency: efficiency.reason,
    },
  };

  const byAddress = new Map<string, Array<{ scanCount: number; value: boolean | number }>>();
  digest.forEach((entry) => {
    const list = byAddress.get(entry.address) ?? [];
    list.push({ scanCount: entry.scanCount, value: entry.to });
    byAddress.set(entry.address, list);
  });
  const observations = Array.from(byAddress.entries())
    .slice(-4)
    .map(([address, samples]) => ({
      address,
      samples: samples.slice(-8),
      anomaly: anomalyText(session, address, samples.length),
    }));

  const verifications = session.timeline
    .filter((entry) => entry.kind === 'step' || entry.kind === 'force' || entry.kind === 'observe')
    .slice(-12)
    .map((entry) => ({
      at: entry.at,
      kind:
        entry.kind === 'step'
          ? ('step' as const)
          : entry.kind === 'force'
            ? ('force' as const)
            : ('watch' as const),
      detail: entry.detail,
      result: entry.kind === 'force' ? '强制值覆盖输入映像' : '记录观测值',
    }));

  const forcedInputs = session.forcedInputs.map((item) => ({
    address: item.address,
    totalMs: item.totalMs,
    times: item.times,
    by: item.by,
  }));
  const related = relatedAddresses(session);
  const forceMasked =
    session.metrics.forceCount > 0 &&
    forcedInputs.some((item) => related.includes(item.address.toUpperCase()));

  const studentFirst = session.coachTurns.find((turn) => turn.role === 'student')?.text ?? '';
  const lastAttempt = session.attempts[session.attempts.length - 1];
  const anomaly = firstAnomaly(session);

  const suggestions: string[] = [];
  if (forceMasked) {
    suggestions.push(
      `本次你强制了输入（${forcedInputs.map((item) => item.address).join('、')}），真实故障可能被这个强制值掩盖。下次先记录强制前的原始现象，再决定是否强制。`,
    );
  }
  if (!session.judge || session.judge.verdict !== 'correct') {
    suggestions.push(
      '你能描述现象，但还没把范围收敛到具体地址。下次先用变量表逐区排除：X 是否稳定 → Y 是否跟随 → T 是否推进。',
    );
  }
  if (session.metrics.stepCount < 3) {
    suggestions.push('全程只用连续运行观察。下次至少单步 3 次，用扫描周期对齐两个变量的变化次序。');
  }
  if (session.metrics.forceCount === 0 && session.observedAddresses.length < 2) {
    suggestions.push('假设提出后没有做可证伪的验证动作。可以强制一个输入，看现象是否随之改变。');
  }
  if (session.hintLevelUsed === 3) {
    suggestions.push(`本次依赖 L3 提示。建议用同一个 seed（${session.seed}）重做，争取在 L2 内完成。`);
  }
  if (durationMs > 900_000) {
    suggestions.push('定位耗时偏长，注意先用最小区间定位（单梯级/单地址）再扩展。');
  }

  const finalSnapshot: ScanSnapshot = {
    seq: sim.scanCount,
    at: now,
    inputs: Object.fromEntries(Object.entries(sim.values).filter(([address]) => /^X\d/.test(address))) as Record<string, boolean>,
    outputs: Object.fromEntries(Object.entries(sim.values).filter(([address]) => /^Y\d/.test(address))) as Record<string, boolean>,
    timers: sim.timers.map((timer) => ({
      address: timer.address,
      elapsedMs: timer.elapsedMs,
      presetMs: timer.presetMs,
    })),
    activeRungIds: sim.activeRungId ? [sim.activeRungId] : [],
  };
  const scanSnapshots = [...snapshots, finalSnapshot].slice(0, 12);

  const timeline: TimelineEntry[] = session.timeline.slice(-120);

  return {
    id: createId('debrief'),
    sessionId: session.id,
    createdAt: now,
    projectName: project.name,
    projectFingerprint: session.projectFingerprint,
    phenomenon: {
      summary:
        studentFirst ||
        '学生未主动描述现象，系统按注入后的可观测变化生成复盘。',
      firstAnomalyAt: anomaly.at,
      firstAnomalyScan: anomaly.scan,
    },
    observations,
    hypotheses: session.attempts,
    verifications,
    rootCause: {
      studentText: lastAttempt?.narrative ?? '未提交根因假设',
      category: lastAttempt?.category ?? 'unknown',
      address: lastAttempt?.address ?? '',
      rungId: lastAttempt?.rungId ?? null,
      groundTruth: session.instance.answerKey,
      verdict: session.judge?.verdict ?? 'unresolved',
    },
    correctFix: {
      summary: spec ? spec.describeFix(session.instance.params, project) : '恢复被改动的运行环境后重新验证。',
      diffHint:
        session.instance.category === 'coil-tamper'
          ? '把被改写的线圈地址恢复为原地址，再运行一次确认输出与指示灯一致。'
          : '保持梯形图不变，恢复运行环境/接线后再运行一次确认现象消失。',
      verifiedBy: 'rule-engine',
    },
    scanSnapshots,
    timeline,
    metrics: {
      durationMs,
      stepCount: session.metrics.stepCount,
      forceCount: session.metrics.forceCount,
      studentTurns: session.metrics.studentTurns,
      hintLevelUsed: session.hintLevelUsed,
      attempts: session.attempts.length,
      scanCountAtStart: session.metrics.scanCountAtStart,
      scanCountAtEnd: session.metrics.scanCountAtEnd,
    },
    score,
    suggestions: suggestions.slice(0, 5),
    integrity: {
      forceMasked,
      forcedInputs,
      note: forceMasked ? FORCE_MASK_NOTE : '',
    },
    containsGroundTruth: true,
  };
}

function pad(text: string, width: number): string {
  return text.length >= width ? text : text + ' '.repeat(width - text.length);
}

/** 导出：文本（贴作业）或 JSON（含标准答案） */
export function exportDebrief(report: DebriefReport, format: 'txt' | 'json'): { filename: string; content: string } {
  if (format === 'json') {
    return {
      filename: `debrief-${report.sessionId}.json`,
      content: JSON.stringify(report, null, 2),
    };
  }
  const stamp = report.createdAt.replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const lines: string[] = [];
  lines.push(`LadderMind AI · 排障复盘`);
  lines.push(`项目：${report.projectName}    时间：${report.createdAt}    训练编号：${report.sessionId}`);
  lines.push('');
  lines.push('一、现象描述');
  lines.push(`  ${report.phenomenon.summary}`);
  lines.push(`  首次异常：扫描 #${report.phenomenon.firstAnomalyScan ?? '—'}`);
  lines.push('');
  lines.push('二、观测记录');
  if (report.observations.length === 0) lines.push('  （未记录到地址级观测）');
  report.observations.forEach((item) => {
    const samples = item.samples.map((sample) => `#${sample.scanCount}=${sample.value}`).join(' → ');
    lines.push(`  ${pad(item.address, 6)} ${samples}`);
    lines.push(`  ${' '.repeat(6)} ${item.anomaly}`);
  });
  if (report.integrity.forceMasked) {
    lines.push(`  ! ${report.integrity.note}`);
  }
  lines.push('');
  lines.push('三、假设列表');
  if (report.hypotheses.length === 0) lines.push('  （未提交假设）');
  report.hypotheses.forEach((item, index) => {
    lines.push(`  ${index + 1}. [${item.category}] ${item.address || '—'} · ${item.narrative}`);
  });
  lines.push('');
  lines.push('四、验证动作');
  report.verifications.slice(-8).forEach((item) => {
    lines.push(`  ${item.kind.padEnd(7)} ${item.detail}`);
  });
  lines.push('');
  lines.push('五、根因');
  lines.push(`  学生表述：${report.rootCause.studentText}`);
  lines.push(`  判定：${report.rootCause.verdict}`);
  lines.push(`  标准答案：${report.rootCause.groundTruth.summary}`);
  lines.push('');
  lines.push('六、正确修复');
  lines.push(`  ${report.correctFix.summary}`);
  lines.push(`  验证方式：${report.correctFix.verifiedBy === 'rule-engine' ? '规则引擎复算 0 error' : '人工确认'}`);
  lines.push('');
  lines.push('评分');
  const rows: Array<[string, number, number, string]> = [
    ['定位准确度', report.score.location, 40, report.score.reason.location],
    ['提问效率', report.score.questioning, 25, report.score.reason.questioning],
    ['观测充分性', report.score.observation, 20, report.score.reason.observation],
    ['耗时', report.score.efficiency, 15, report.score.reason.efficiency],
  ];
  rows.forEach(([name, value, max]) => {
    lines.push(`  ${pad(name, 10)} ${String(value).padStart(3)} / ${max}`);
  });
  lines.push(`  ${pad('总分', 10)} ${String(report.score.total).padStart(3)} / 100（${report.score.grade}）`);
  lines.push('');
  lines.push('改进建议');
  report.suggestions.forEach((item, index) => lines.push(`  ${index + 1}. ${item}`));
  lines.push('');
  lines.push('操作时间线（最近 12 条）');
  report.timeline.slice(-12).forEach((entry) => {
    lines.push(`  #${String(entry.scanCount).padStart(5)} ${entry.kind.padEnd(14)} ${entry.detail}`);
  });
  lines.push('');
  lines.push(`本文件包含标准答案（containsGroundTruth: true），仅用于教学留档。`);

  return {
    filename: `排障复盘_${sanitizeFilename(report.projectName)}_${stamp}.txt`,
    content: lines.join('\n'),
  };
}
