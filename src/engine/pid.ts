/**
 * PID 功能块语义（v2）。
 *
 * 与扫描周期解耦：内部按 `sampleMs` 累加采样，只有累计到采样时间才更新一次输出，
 * 因此 1× / 10× 速度下整定结果一致。
 *
 * 抗积分饱和采用**条件积分法**（docs/compiler-and-instruction-set.md §5.6）：
 * - 计算未限幅输出 `raw = P + I + D`；
 * - 若 raw 已越上限且误差为正（还会继续把积分往上推），或越下限且误差为负，则**冻结积分**；
 * - 否则接受本次积分增量；最终输出钳制到 [outMin, outMax]。
 *
 * 手动 / 自动切换采用无扰切换：进入手动的瞬间把积分项反算成 `mvManual - P - D`，
 * 这样切回自动时输出从手动值附近继续，不会跳变。
 */

export interface PidConfig {
  kp: number;
  ki: number;
  kd: number;
  sampleMs: number;
  outMin: number;
  outMax: number;
}

export interface PidMemory {
  integral: number;
  lastError: number;
  lastMv: number;
  /** 是否已经完成第一次采样（首拍 D 项为 0，避免误差冲击） */
  initialized: boolean;
  /** 采样时间累加器（ms） */
  sampleAccMs: number;
  /** 上一拍是否为自动，用于识别手动→自动切换 */
  lastAuto: boolean;
  /** 已在自动模式运行过至少一拍（切换时做无扰反算） */
  autoSeen: boolean;
}

export interface PidStepInput {
  pv: number;
  sp: number;
  /** 自动 / 手动（true = 自动） */
  auto: boolean;
  /** 手动模式下的输出值 */
  manual: number;
  /** 本次扫描的逻辑步长（ms） */
  dtMs: number;
}

export interface PidStepResult {
  memory: PidMemory;
  mv: number;
  error: number;
  p: number;
  i: number;
  d: number;
  /** 输出是否被限幅 */
  saturated: boolean;
  mode: 'auto' | 'manual';
  /** 本拍是否执行了 PID 采样（false = 未到采样时间，保持上一输出） */
  sampled: boolean;
}

export function createPidMemory(): PidMemory {
  return {
    integral: 0,
    lastError: 0,
    lastMv: 0,
    initialized: false,
    sampleAccMs: 0,
    lastAuto: true,
    autoSeen: false,
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function stepPid(config: PidConfig, memory: PidMemory, input: PidStepInput): PidStepResult {
  const min = Math.min(config.outMin, config.outMax);
  const max = Math.max(config.outMin, config.outMax);
  const error = input.sp - input.pv;
  const p = config.kp * error;

  if (!input.auto) {
    const manual = clamp(input.manual, min, max);
    // 无扰切换：把积分反算成「手动输出 - P - D」，切回自动时输出连续
    const integral = manual - p;
    return {
      memory: {
        ...memory,
        integral,
        lastError: error,
        lastMv: manual,
        initialized: true,
        sampleAccMs: 0,
        lastAuto: false,
        autoSeen: memory.autoSeen,
      },
      mv: manual,
      error,
      p,
      i: integral,
      d: 0,
      saturated: manual !== input.manual,
      mode: 'manual',
      sampled: false,
    };
  }

  const acc = memory.sampleAccMs + Math.max(0, input.dtMs);
  const sampleMs = Math.max(1, config.sampleMs);
  if (memory.initialized && acc < sampleMs) {
    // 未到采样时间：保持上一输出，只推进累加器
    return {
      memory: { ...memory, sampleAccMs: acc, lastAuto: true },
      mv: memory.lastMv,
      error,
      p,
      i: memory.integral,
      d: 0,
      saturated: memory.lastMv >= max || memory.lastMv <= min,
      mode: 'auto',
      sampled: false,
    };
  }

  const dt = Math.max(0.001, acc / 1000);
  const d = memory.initialized ? (config.kd * (error - memory.lastError)) / dt : 0;
  // 手动 → 自动：积分已由手动分支反算，直接沿用
  let integral = memory.integral;
  const candidate = integral + config.ki * error * dt;
  const raw = p + candidate + d;
  const satHigh = raw > max && error > 0;
  const satLow = raw < min && error < 0;
  if (!satHigh && !satLow) integral = candidate;

  const unsat = p + integral + d;
  const mv = clamp(unsat, min, max);
  return {
    memory: {
      integral,
      lastError: error,
      lastMv: mv,
      initialized: true,
      sampleAccMs: 0,
      lastAuto: true,
      autoSeen: true,
    },
    mv,
    error,
    p,
    i: integral,
    d,
    saturated: unsat > max || unsat < min,
    mode: 'auto',
    sampled: true,
  };
}
