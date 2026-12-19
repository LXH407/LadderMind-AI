/**
 * 工程视图的编译产物订阅。
 *
 * 面板只在打开时挂载，因此这里也只在该组件生命周期里读取编译产物：
 * - 首次挂载立即取（引擎启动 / 项目变更时已按 300ms 防抖预热，通常直接命中缓存）；
 * - 项目变更后 300ms 防抖再取，避免每敲一个字符编译一次；
 * - 不订阅扫描 tick：扫描期不会重新编译，也不会引起面板重绘。
 */
import { useEffect, useRef, useState } from 'react';
import type { LadderProject } from '../../types';
import type { CompileResult } from '../../ir/types';
import { getCompileArtifact } from '../../engine';

export interface CompilerSnapshot {
  result: CompileResult;
  /** 该产物首次编译耗时（ms） */
  compileMs: number;
}

export function useCompilerArtifact(project: LadderProject, debounceMs = 300): CompilerSnapshot | null {
  const [snapshot, setSnapshot] = useState<CompilerSnapshot | null>(null);
  const hasSnapshot = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const read = () => {
      const { result, compileMs } = getCompileArtifact(project);
      if (cancelled) return;
      hasSnapshot.current = true;
      setSnapshot({ result, compileMs });
    };

    if (!hasSnapshot.current) {
      // 首次打开：同步读缓存，面板不等待防抖
      read();
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setTimeout(read, debounceMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [project, debounceMs]);

  return snapshot;
}
