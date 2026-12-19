/**
 * 工程视图（只读）：桌面为对话框，手机端为全屏浮层，内容与数据源完全一致。
 *
 * 面板只在打开时挂载：关闭后不读编译产物、不订阅项目，避免后台重算；
 * 打开时先读引擎缓存（项目变更后 300ms 防抖预热），项目继续编辑再 300ms 防抖刷新。
 */
import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import Badge from '../../components/common/Badge';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { LadderProject } from '../../types';
import { closeEngineering, ENGINEERING_TABS, engineeringStore, setEngineeringTab } from '../../store/engineeringStore';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { setMobileTab } from '../../store/actions';
import { sanitizeFilename } from '../../utils/download';
import CrossRefTable from './CrossRefTable';
import InstructionTable from './InstructionTable';
import MemoryMapView from './MemoryMapView';
import VersionPanel from './VersionPanel';
import { useCompilerArtifact, type CompilerSnapshot } from './useCompilerArtifact';
import { shortFingerprint } from './versionDiff';
import './engineering.css';

function Stat({
  label,
  value,
  stat,
  mono = false,
}: {
  label: string;
  value: string;
  stat: string;
  mono?: boolean;
}) {
  return (
    <div className="lm-eng__head-stat">
      <span className="lm-eng__head-stat-label">{label}</span>
      <span className={`lm-eng__head-stat-value${mono ? ' lm-eng__mono' : ''}`} data-stat={stat}>
        {value}
      </span>
    </div>
  );
}

/** 打开工程视图时跳转：先选中梯级（RungList 会自动滚动到目标并加 is-selected），再关闭面板 */
function useJumpActions(isMobile: boolean) {
  return useMemo(() => {
    const jumpToRung = (rungId: string, elementId?: string) => {
      if (!projectStore.getState().project.rungs.some((rung) => rung.id === rungId)) return;
      projectStore.dispatch({ type: 'project/selectRung', rungId });
      closeEngineering();
      if (isMobile) setMobileTab('ladder');
      else if (elementId) {
        // 桌面端关闭浮层后梯级已高亮；元件级定位由梯级内的选中态承担（不额外改项目）
        document.querySelector(`[data-rung-id="${rungId}"]`)?.scrollIntoView({ block: 'nearest' });
      }
    };
    const focusVariable = (address: string) => {
      engineeringStore.dispatch({ type: 'engineering/focusVariable', address });
      closeEngineering();
      if (isMobile) setMobileTab('variables');
    };
    return { jumpToRung, focusVariable };
  }, [isMobile]);
}

function EngineeringPanel({ project, isMobile }: { project: LadderProject; isMobile: boolean }) {
  const tab = useStoreSelector(engineeringStore, (state) => state.tab);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const artifact: CompilerSnapshot | null = useCompilerArtifact(project);
  const { jumpToRung, focusVariable } = useJumpActions(isMobile);
  const fileBase = sanitizeFilename(project.name);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeEngineering();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const result = artifact?.result;
  const ok = Boolean(result) && result!.errors.every((error) => error.severity !== 'error');
  const errorCount = result?.errors.filter((error) => error.severity === 'error').length ?? 0;

  return (
    <div className="lm-eng" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) closeEngineering();
    }}>
      <div
        className={`lm-eng__card${isMobile ? ' lm-eng__card--mobile' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lm-eng-title"
        data-eng-tab={tab}
      >
        <header className="lm-eng__head">
          <div className="lm-eng__heading">
            <span className="lm-eng__eyebrow">工程视图 · 只读编译产物</span>
            <h2 className="lm-eng__title" id="lm-eng-title">
              工程
            </h2>
          </div>
          <div className="lm-eng__summary" aria-label="编译摘要">
            <Stat label="编译耗时" value={artifact ? `${artifact.compileMs.toFixed(1)}ms` : '—'} stat="compile-ms" />
            <Stat
              label="指令条数"
              value={result ? `${result.stats.instrCount} 条` : '—'}
              stat="instr-count"
            />
            <div className="lm-eng__head-stat">
              <span className="lm-eng__head-stat-label">编译结果</span>
              <span className="lm-eng__head-stat-value" data-stat="status">
                <Badge tone={!result ? 'neutral' : ok ? 'success' : 'danger'}>
                  {!result ? '读取中' : ok ? '成功' : `${errorCount} 条错误`}
                </Badge>
              </span>
            </div>
            <Stat
              label="指纹"
              value={result ? shortFingerprint(result.fingerprint) : '—'}
              stat="fingerprint"
              mono
            />
            <Stat label="梯级" value={result ? `${result.stats.rungCount} 个` : '—'} stat="rung-count" />
          </div>
          <button ref={closeRef} type="button" className="lm-eng__close" aria-label="关闭工程视图" onClick={closeEngineering}>
            ×
          </button>
        </header>

        <div className="lm-eng__tabs" role="tablist" aria-label="工程视图页签">
          {ENGINEERING_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`lm-eng__tab${tab === item.id ? ' is-active' : ''}`}
              onClick={() => setEngineeringTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="lm-eng__body">
          {!result ? (
            <p className="lm-eng__empty-text">正在读取编译产物…</p>
          ) : tab === 'listing' ? (
            <InstructionTable lines={result.listing.lines} fileBase={fileBase} onJumpToRung={jumpToRung} />
          ) : tab === 'xref' ? (
            <CrossRefTable entries={result.crossRef} onJumpToRung={jumpToRung} onFocusVariable={focusVariable} />
          ) : tab === 'memory' ? (
            <MemoryMapView memoryMap={result.memoryMap} stats={result.stats} symbols={result.symbols} />
          ) : artifact ? (
            <VersionPanel project={project} artifact={artifact} />
          ) : null}
        </div>

        <footer className="lm-eng__foot">
          <span className="lm-eng__hint">
            只读视图：不修改项目；指令地址与操作数来自 compileProject()，地址按编译产物（I/Q/M）显示。
          </span>
          <span className="lm-eng__hint lm-eng__hint--right">Esc 关闭</span>
        </footer>
      </div>
    </div>
  );
}

/** 工程视图入口的渲染容器：关闭时不挂载任何内容 */
export function EngineeringDialog() {
  const open = useStoreSelector(engineeringStore, (state) => state.open);
  const project = useStoreSelector(projectStore, (state) => state.project);
  const isMobile = useMediaQuery('(max-width: 899px)');

  if (!open) return null;
  return createPortal(<EngineeringPanel project={project} isMobile={isMobile} />, document.body);
}

export default EngineeringDialog;
