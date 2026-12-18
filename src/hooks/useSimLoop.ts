import { useEffect } from 'react';
import { getActiveAdapter } from '../adapters';
import { scanIntervalMs } from '../engine';
import { projectStore } from '../store/projectStore';
import { simStore } from '../store/simStore';

/** 渲染上限 ~30fps：扫描仍按时推进，只是合并成每帧一次渲染 */
const RENDER_FRAME_MS = 33;

/**
 * 全应用唯一的仿真时钟（挂载在 AppShell）。
 * - 每帧累加墙钟时间，按速度档位换算应执行的扫描次数；
 * - 一帧内可批量推进多次扫描（避免高倍速下 100fps 渲染拖死 UI）；
 * - 通过当前适配器读输入映像 / 写输出映像，与真实模式同一条调用路径；
 * - 标签页隐藏时清空累加器，避免切回时定时器「跳秒」。
 */
export function useSimLoop(): void {
  useEffect(() => {
    let rafId = 0;
    let lastFrame = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let accumulator = 0;
    let lastRender = 0;
    let busy = false;

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);

      const state = simStore.getState();
      if (state.status !== 'running') {
        accumulator = 0;
        lastFrame = now;
        return;
      }

      const delta = Math.min(250, now - lastFrame);
      lastFrame = now;
      accumulator += delta;

      const interval = scanIntervalMs(state.speed);
      // 注意：渲染节流发生在扣减累加器之前，否则被丢弃的扫描会让模拟时间倒退
      const due = Math.floor(accumulator / interval);
      if (due <= 0) return;
      if (busy || now - lastRender < RENDER_FRAME_MS) return;

      const scans = Math.min(due, 200);
      accumulator -= scans * interval;
      lastRender = now;
      busy = true;
      const project = projectStore.getState().project;
      const adapter = getActiveAdapter();

      const run = async () => {
        try {
          const inputs = adapter ? (await adapter.readInputs()).inputs : undefined;
          // await 期间状态可能已被暂停 / 复位，丢弃本次扫描
          if (simStore.getState().status !== 'running') return;
          simStore.dispatch({ type: 'sim/advance', project, scans, inputs });
          if (adapter) await adapter.writeOutputs(simStore.getState().io.outputs);
        } finally {
          busy = false;
        }
      };
      void run();
    };

    const handleVisibility = () => {
      lastFrame = typeof performance !== 'undefined' ? performance.now() : Date.now();
      accumulator = 0;
    };

    rafId = requestAnimationFrame(frame);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);
}

export default useSimLoop;
