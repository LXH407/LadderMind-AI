/**
 * TON（接通延时）定时器。
 * 累加步长使用模拟时间步长（默认 100ms），与墙钟解耦：
 * 速度档位只改变扫描间隔，因此任何速度下定时器逻辑完全一致。
 */

export interface TimerMemory {
  presetMs: number;
  elapsedMs: number;
  done: boolean;
  lastInput: boolean;
}

export function createTimer(presetMs: number): TimerMemory {
  return { presetMs, elapsedMs: 0, done: false, lastInput: false };
}

/**
 * 推进一个 TON：
 * - 输入为 true 时按 stepMs 累加，到达预设后 done = true；
 * - 输入为 false 时立即清零（TON 非保持型）；
 * - 预设值与当前不一致（≠ 预设值）时先复位，避免改预设后残留旧进度。
 */
export function stepTon(timer: TimerMemory, input: boolean, stepMs: number, presetMs?: number): TimerMemory {
  const preset = presetMs ?? timer.presetMs;
  const base: TimerMemory = preset === timer.presetMs ? timer : { ...timer, presetMs: preset, elapsedMs: 0, done: false };
  if (!input) {
    return base.elapsedMs === 0 && !base.done && !base.lastInput ? base : { ...base, elapsedMs: 0, done: false, lastInput: false };
  }
  const elapsed = Math.min(base.presetMs, base.elapsedMs + Math.max(0, stepMs));
  return {
    presetMs: base.presetMs,
    elapsedMs: elapsed,
    done: elapsed >= base.presetMs,
    lastInput: true,
  };
}
