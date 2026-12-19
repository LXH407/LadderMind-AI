/**
 * 候选生成 + 三道门禁（docs §2.3 / §3.5）。
 *
 * G1 静态不可见：规则引擎视角下不得新增 error / warning；
 * G2 潜伏期：未武装时，注入前后各 3 个扫描结果必须逐字段一致；
 * G3 局部性：单次注入只影响 1 个地址或 1 个元件。
 */
import type { LadderProject, SimState } from '../types';
import type { AnswerKey, FaultCandidate, FaultParams, FaultSpec, ShadowPatch } from '../types/faults';
import { runRules } from '../rules';
import { scanOnce } from '../engine/scanCycle';
import { createPlantState } from '../engine/plantModels';
import { listFaultSpecs } from './registry';
import { applyShadowPatches } from './shadow';
import { allPouRungs } from '../project/pous';

export interface ProjectGate {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  intentionalErrors: boolean;
  reason: string;
}

/** 开启门禁（Q2）：warning 可开启；存在 error 或 intentionalErrors 时禁用 */
export function gateProject(project: LadderProject): ProjectGate {
  const issues = runRules(project);
  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = issues.filter((issue) => issue.severity === 'warning').length;
  const intentionalErrors = project.meta?.intentionalErrors === true;
  if (intentionalErrors) {
    return {
      ok: false,
      errorCount,
      warningCount,
      intentionalErrors,
      reason: '当前是错误示例模板，静态问题会与注入故障混淆，请先修复或换模板',
    };
  }
  if (errorCount > 0) {
    return {
      ok: false,
      errorCount,
      warningCount,
      intentionalErrors,
      reason: `当前程序还有 ${errorCount} 个错误，先修好再开始排障训练`,
    };
  }
  return {
    ok: true,
    errorCount,
    warningCount,
    intentionalErrors,
    reason: warningCount > 0 ? `存在 ${warningCount} 个警告，不影响训练` : '程序静态检查通过',
  };
}

/** 未武装时的基准仿真态（只用于门禁比对，不进入 UI） */
function neutralSimState(): SimState {
  return {
    status: 'idle',
    plcMode: 'mock',
    adapterLabel: '模拟 PLC',
    adapterStatus: 'connected',
    scanCount: 0,
    cycleMs: 100,
    speed: 1,
    values: {},
    origins: {},
    forced: {},
    timers: [],
    counters: [],
    pids: [],
    words: { IW: new Array<number>(8).fill(0), QW: new Array<number>(8).fill(0), MW: new Array<number>(32).fill(0) },
    rungStates: {},
    elementStates: {},
    activeRungId: null,
    io: {
      inputs: new Array<boolean>(18).fill(false),
      outputs: new Array<boolean>(18).fill(false),
      internal: new Array<boolean>(32).fill(false),
    },
    plant: createPlantState('generic'),
    lastScanAt: null,
    lastScanDurationMs: 0,
  };
}

function scanFingerprint(project: LadderProject, scans: number): string[] {
  let state = neutralSimState();
  const frames: string[] = [];
  for (let index = 0; index < scans; index += 1) {
    // 独立编译上下文：影子工程即使编译失败也不污染主编译缓存 / 回退提示
    const result = scanOnce(project, state, { isolated: true });
    frames.push(
      JSON.stringify({
        values: result.values,
        io: result.io,
        timers: result.timers.map((timer) => [timer.address, timer.elapsedMs, timer.done]),
        rungs: result.rungStates,
        changed: result.changed,
      }),
    );
    state = {
      ...state,
      scanCount: result.scanCount,
      values: result.values,
      io: result.io,
      timers: result.timers,
      rungStates: result.rungStates,
      elementStates: result.elementStates,
      activeRungId: result.activeRungId,
      plant: result.plant,
    };
  }
  return frames;
}

function countBySeverity(project: LadderProject): { errors: number; warnings: number } {
  const issues = runRules(project);
  return {
    errors: issues.filter((issue) => issue.severity === 'error').length,
    warnings: issues.filter((issue) => issue.severity === 'warning').length,
  };
}

/** 单个候选的三道门禁 */
export function evaluateCandidate(
  spec: FaultSpec,
  params: FaultParams,
  project: LadderProject,
  answerKey: AnswerKey,
): FaultCandidate {
  const patches = buildPatches(spec, params, project);
  const shadow = applyShadowPatches(project, patches);
  const ruleProject = spec.ruleProject ? spec.ruleProject(params, project) : project;

  const baseline = countBySeverity(project);
  const shadowed = countBySeverity(ruleProject);
  const gates = { static: false, latent: false, local: false };
  const reasons: string[] = [];

  // G1 静态不可见
  gates.static = shadowed.errors <= baseline.errors && shadowed.warnings <= baseline.warnings;
  if (!gates.static) reasons.push('注入后静态检查新增问题');

  // G2 潜伏期：未武装时注入前后逐字段一致
  const designFrames = scanFingerprint(project, 3);
  const shadowFrames = scanFingerprint(shadow, 3);
  gates.latent = designFrames.every((frame, index) => frame === shadowFrames[index]);
  if (!gates.latent) reasons.push('未武装前扫描结果与无故障运行不一致');

  // G3 局部性：只影响 1 个地址或 1 个元件（按语义目标计数，而不是参数字段数）
  const targets = new Set<string>();
  if (spec.id === 'interlock-short' && 'bypassElementId' in params) {
    targets.add(params.bypassElementId);
  } else if (spec.id === 'coil-tamper' && 'coilElementId' in params) {
    targets.add(params.coilElementId);
  } else if ('timerAddress' in params) {
    targets.add(params.timerAddress);
  } else if ('address' in params) {
    targets.add(params.address);
  }
  gates.local = targets.size === 1;
  if (!gates.local) reasons.push('命中面超过单个地址/元件');

  return {
    spec,
    params,
    answerKey,
    gates,
    reason: reasons.length > 0 ? reasons.join('；') : undefined,
  };
}

/** 把参数翻译成结构级补丁（值级故障返回空数组） */
export function buildPatches(spec: FaultSpec, params: FaultParams, project: LadderProject): ShadowPatch[] {
  if (spec.id === 'interlock-short' && 'bypassElementId' in params) {
    const elementIds = Array.from(new Set([params.bypassElementId, ...((params as { bypassElementIds?: string[] }).bypassElementIds ?? [])]));
    const patches: ShadowPatch[] = [];
    elementIds.forEach((elementId) => {
      const rung = allPouRungs(project).find((item) => item.elements.some((element) => element.id === elementId));
      if (!rung) return;
      patches.push({ elementId, rungId: rung.id, field: 'bypass', to: true });
    });
    return patches;
  }
  if (spec.id === 'coil-tamper' && 'coilElementId' in params) {
    const rung = allPouRungs(project).find((item) =>
      item.elements.some((element) => element.id === params.coilElementId),
    );
    if (!rung) return [];
    return [
      {
        elementId: params.coilElementId,
        rungId: rung.id,
        field: 'address' as const,
        from: params.fromAddress,
        to: params.toAddress,
      },
    ];
  }
  return [];
}

export function assertSolvable(candidate: FaultCandidate): boolean {
  const { static: staticGate, latent, local } = candidate.gates;
  return staticGate && latent && local;
}

let cache: { key: string; pool: FaultCandidate[] } | null = null;

function poolKey(project: LadderProject): string {
  return `${project.id}:${project.updatedAt}:${allPouRungs(project).length}:${project.variables.length}:${project.types?.length ?? 0}`;
}

/** 构建可解候选池（按项目缓存；按钮禁用态与抽题共用） */
export function buildCandidates(project: LadderProject): FaultCandidate[] {
  const key = poolKey(project);
  if (cache && cache.key === key) return cache.pool;

  const pool: FaultCandidate[] = [];
  listFaultSpecs().forEach((spec) => {
    try {
      if (!spec.applicable(project)) return;
      spec.candidates(project).forEach((params) => {
        try {
          const candidate = evaluateCandidate(spec, params, project, spec.answerKey(params, project));
          if (assertSolvable(candidate)) pool.push(candidate);
        } catch (error) {
          console.warn('[faults] 候选门禁执行失败，已跳过', spec.id, error);
        }
      });
    } catch (error) {
      console.warn('[faults] 故障类别不可用，已跳过', spec.id, error);
    }
  });

  cache = { key, pool };
  return pool;
}
