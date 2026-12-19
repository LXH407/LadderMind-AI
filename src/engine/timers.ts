/**
 * 定时器语义（v2：TON / TOF / TP / TONR）。
 *
 * 累加步长使用模拟时间步长（默认 100ms），与墙钟解耦：
 * 速度档位只改变扫描间隔，因此任何速度下定时器逻辑完全一致。
 *
 * 四种定时器的完成位 Q 都存放在 `done`（与实例槽快照一致）：
 * - TON 接通延时：IN 为真累计，到 PT 后 Q=1；IN 为假立即清零；
 * - TOF 断电延时：IN 为真时 Q=1 且 ET 清零；IN 变假后继续计时，到 PT 才 Q=0；
 * - TP  脉冲：IN 上升沿产生一个宽度为 PT 的单脉冲，脉冲期间新的上升沿被忽略；
 * - TONR 保持型：IN 为真累计，IN 为假保持；RESET 为真时清零。
 */
export type TimerKind = 'TON' | 'TOF' | 'TP' | 'TONR';

export interface TimerMemory {
  presetMs: number;
  elapsedMs: number;
  done: boolean;
  lastInput: boolean;
  /** 定时器种类（跨扫描快照携带，用于切换元件种类时重建语义） */
  kind?: TimerKind;
  /** TP 是否处于脉冲输出期 */
  active?: boolean;
  /** TONR 复位输入电平（监视用，不参与「计时中」判定） */
  reset?: boolean;
}

export function createTimer(presetMs: number, kind: TimerKind = 'TON'): TimerMemory {
  return { presetMs, elapsedMs: 0, done: false, lastInput: false, kind, active: false };
}

/** 预设值变化时先复位，避免改预设后残留旧进度 */
function baseOf(timer: TimerMemory, presetMs: number | undefined, kind: TimerKind): TimerMemory {
  const preset = presetMs ?? timer.presetMs;
  if (preset === timer.presetMs && timer.kind === kind) return timer;
  return { presetMs: preset, elapsedMs: 0, done: false, lastInput: timer.lastInput, kind, active: false };
}

/**
 * 推进一个 TON：
 * - 输入为 true 时按 stepMs 累加，到达预设后 done = true；
 * - 输入为 false 时立即清零（TON 非保持型）。
 */
export function stepTon(timer: TimerMemory, input: boolean, stepMs: number, presetMs?: number): TimerMemory {
  const base = baseOf(timer, presetMs, 'TON');
  if (!input) {
    return base.elapsedMs === 0 && !base.done && !base.lastInput
      ? base
      : { ...base, elapsedMs: 0, done: false, lastInput: false, active: false };
  }
  const elapsed = Math.min(base.presetMs, base.elapsedMs + Math.max(0, stepMs));
  return {
    presetMs: base.presetMs,
    elapsedMs: elapsed,
    done: elapsed >= base.presetMs,
    lastInput: true,
    kind: 'TON',
    active: elapsed < base.presetMs,
  };
}

/**
 * TOF 断电延时：
 * - IN 为真：Q=1，ET=0；
 * - IN 为假：从当前 ET 继续累计，到 PT 后 Q=0，ET 保持 PT；
 * - IN 再次变真：立即恢复 Q=1 并把 ET 清零。
 */
export function stepTof(timer: TimerMemory, input: boolean, stepMs: number, presetMs?: number): TimerMemory {
  const base = baseOf(timer, presetMs, 'TOF');
  if (input) {
    return {
      presetMs: base.presetMs,
      elapsedMs: 0,
      done: true,
      lastInput: true,
      kind: 'TOF',
      active: false,
    };
  }
  if (base.elapsedMs >= base.presetMs) {
    return { ...base, presetMs: base.presetMs, elapsedMs: base.presetMs, done: false, lastInput: false, active: false };
  }
  // 从未接通（没有上升沿）时 TOF 不启动，否则上电就会凭空输出一个延时窗口
  if (!base.lastInput && !base.active) {
    return { ...base, presetMs: base.presetMs, elapsedMs: 0, done: false, lastInput: false, active: false };
  }
  const elapsed = Math.min(base.presetMs, base.elapsedMs + Math.max(0, stepMs));
  return {
    presetMs: base.presetMs,
    elapsedMs: elapsed,
    done: elapsed < base.presetMs,
    lastInput: false,
    kind: 'TOF',
    active: elapsed < base.presetMs,
  };
}

/**
 * TP 脉冲：
 * - IN 上升沿启动一个 PT 宽的脉冲（若正在脉冲中，新的上升沿被忽略）；
 * - 脉冲期间 Q=1、ET 累加；到 PT 后 Q=0、ET 保持 PT；
 * - 脉冲结束后 ET 清零，等待下一个上升沿。
 */
export function stepTp(timer: TimerMemory, input: boolean, stepMs: number, presetMs?: number): TimerMemory {
  const base = baseOf(timer, presetMs, 'TP');
  const rising = input && !base.lastInput;
  let active = Boolean(base.active);
  let elapsed = base.elapsedMs;
  if (!active && rising) {
    // 上升沿启动脉冲：本拍只置位，不累加，保证脉宽至少为 PT
    active = true;
    elapsed = 0;
  } else if (active) {
    elapsed = Math.min(base.presetMs, elapsed + Math.max(0, stepMs));
    if (elapsed >= base.presetMs) active = false;
  } else {
    elapsed = 0;
  }
  return {
    presetMs: base.presetMs,
    elapsedMs: elapsed,
    done: active,
    lastInput: input,
    kind: 'TP',
    active,
  };
}

/**
 * TONR 保持型接通延时：
 * - RESET 为真：ET=0、Q=0（复位优先）；
 * - IN 为真：累计 ET，到 PT 后 Q=1；
 * - IN 为假：保持 ET 与 Q（断电保持）。
 */
export function stepTonr(
  timer: TimerMemory,
  input: boolean,
  reset: boolean,
  stepMs: number,
  presetMs?: number,
): TimerMemory {
  const base = baseOf(timer, presetMs, 'TONR');
  if (reset) {
    return {
      presetMs: base.presetMs,
      elapsedMs: 0,
      done: false,
      lastInput: input,
      kind: 'TONR',
      active: false,
      reset: true,
    };
  }
  const elapsed = input ? Math.min(base.presetMs, base.elapsedMs + Math.max(0, stepMs)) : base.elapsedMs;
  return {
    presetMs: base.presetMs,
    elapsedMs: elapsed,
    done: elapsed >= base.presetMs,
    lastInput: input,
    kind: 'TONR',
    active: input && elapsed < base.presetMs,
    reset: false,
  };
}

/** 按种类分派（VM 与旧引擎共用同一套实现） */
export function stepTimer(
  kind: TimerKind,
  timer: TimerMemory,
  input: boolean,
  reset: boolean,
  stepMs: number,
  presetMs?: number,
): TimerMemory {
  if (kind === 'TOF') return stepTof(timer, input, stepMs, presetMs);
  if (kind === 'TP') return stepTp(timer, input, stepMs, presetMs);
  if (kind === 'TONR') return stepTonr(timer, input, reset, stepMs, presetMs);
  return stepTon(timer, input, stepMs, presetMs);
}
