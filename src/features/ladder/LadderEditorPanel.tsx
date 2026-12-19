import { lazy, Suspense, useEffect, useState } from 'react';
import type { ElementKind, MathOperator, Pou } from '../../types';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Panel from '../../components/layout/Panel';
import { LIMITS } from '../../constants/limits';
import { SIM_STATUS_LABELS } from '../../constants/addresses';
import {
  addElement,
  addRung,
  clearRungs,
  deleteRung,
  duplicateRung,
  insertRung,
  moveRung,
  toast,
} from '../../store/actions';
import { useFormatAddress } from '../../hooks/useAddressDisplay';
import { useRuleSummary } from '../../hooks/useRuleSummary';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { simStore } from '../../store/simStore';
import { getPou } from '../../project/pous';
import ElementPalette from './ElementPalette';
import RungList from './RungList';
import PouBar from '../pou/PouBar';
import { PanelSkeleton } from '../../components/common/Skeleton';

// 次要视图与侧栏按需加载，不占首屏预算：
// - 元件检视器（约 49KB 源）：只有选中元件时才需要；
// - 局部变量表 / ST 编辑器：切换页签时才需要；
// - FBD / IL：切换语言视图时才需要。
const ElementInspector = lazy(() => import('./ElementInspector'));
const LocalVariableTable = lazy(() => import('../pou/LocalVariableTable'));
const StEditor = lazy(() => import('../st/StEditor'));
const FbdView = lazy(() => import('../fbd/FbdView'));
const IlView = lazy(() => import('../il/IlView'));

type EditorTab = 'ladder' | 'st' | 'fbd' | 'il' | 'vars';

/** 左窗口：梯形图行式编辑器（桌面与移动端共用同一套数据与 store） */
export function LadderEditorPanel() {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const activePouId = useStoreSelector(projectStore, (state) => state.activePouId);
  const selectedRungId = useStoreSelector(projectStore, (state) => state.selectedRungId);
  const status = useStoreSelector(simStore, (state) => state.status);
  const activeRungId = useStoreSelector(simStore, (state) => state.activeRungId);
  const simPouName = useStoreSelector(simStore, (state) => state.activePouName);
  const callTrace = useStoreSelector(simStore, (state) => state.callTrace);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [tab, setTab] = useState<EditorTab>('ladder');
  const format = useFormatAddress();
  // 编辑期规则检查：300ms 防抖，只做计数提示，不阻塞输入也不写项目
  const ruleSummary = useRuleSummary(project);
  const ruleHint = ruleSummary.checking
    ? '规则检查中…'
    : ruleSummary.count === 0
      ? '规则通过'
      : `规则 ${ruleSummary.count} 条`;

  const locked = status === 'running';
  const pou: Pou = getPou(project, activePouId);
  const rungs = pou.rungs;
  // 切换 POU / 切换体语言时，页签跟随体语言；手动切「局部变量」不受影响
  useEffect(() => {
    setTab(pou.bodyKind === 'st' ? 'st' : 'ladder');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pou.id, pou.bodyKind, project.id]);
  const rung = rungs.find((item) => item.id === selectedRungId) ?? rungs[0] ?? null;
  const element = rung?.elements.find((item) => item.id === selectedElementId) ?? null;
  const activeIndex = rungs.findIndex((item) => item.id === activeRungId);
  const traceEntries = (callTrace ?? []).filter((entry) => entry.kind !== 'rung');
  const lastTrace = traceEntries[traceEntries.length - 1];
  const visitedPous = [...new Set((callTrace ?? []).map((entry) => entry.pouName))];

  const selectRung = (rungId: string) => {
    projectStore.dispatch({ type: 'project/selectRung', rungId });
    const next = projectStore.getState().project.rungs.find((item) => item.id === rungId);
    if (next && !next.elements.some((item) => item.id === selectedElementId)) setSelectedElementId(null);
  };

  const insertElement = (kind: ElementKind, mathOp?: MathOperator) => {
    if (!rung) {
      toast('warning', '请先新增一个梯级');
      return;
    }
    if (rung.elements.length >= LIMITS.maxElementsPerRung) {
      toast('warning', `单梯级元件已达上限 ${LIMITS.maxElementsPerRung} 个`);
      return;
    }
    addElement(rung.id, kind);
    const next = projectStore.getState().project.rungs.find((item) => item.id === rung.id);
    const added = next?.elements[next.elements.length - 1];
    if (added) {
      if (mathOp && added.kind === 'MATH') {
        projectStore.dispatch({
          type: 'element/update',
          rungId: rung.id,
          elementId: added.id,
          patch: {
            math: {
              op: mathOp,
              dst: added.math?.dst ?? 'MW0',
              a: added.math?.a ?? '0',
              b: added.math?.b ?? '0',
            },
          },
        });
      }
      setSelectedElementId(added.id);
    }
  };

  /** 梯级级操作都在当前 POU 内生效：切 POU 后按钮作用对象随之切换 */
  const currentRungId = rung?.id ?? null;

  /** FBD 点击块：选中元件 + 同步梯级（LD / FBD 共用同一份选中态） */
  const selectFromFbd = (rungId: string, elementId: string) => {
    if (rungId !== selectedRungId) projectStore.dispatch({ type: 'project/selectRung', rungId });
    setSelectedElementId(elementId);
  };

  /** FBD 「在梯形图中定位」：切回梯形图页签并滚动到对应梯级 */
  const locateInLadder = (rungId: string, elementId: string) => {
    projectStore.dispatch({ type: 'project/selectRung', rungId });
    setSelectedElementId(elementId);
    setTab('ladder');
    window.setTimeout(() => {
      document.querySelector(`[data-rung-id="${rungId}"]`)?.scrollIntoView({ block: 'nearest' });
    }, 0);
  };

  const stBodyNotice = (title: string, description: string, openSt: () => void) => (
    <div className="lm-st-notice" data-st-notice>
      <h3 className="lm-st-notice__title">{title}</h3>
      <p className="lm-st-notice__text">{description}</p>
      <div className="lm-st-notice__actions">
        <Button size="sm" variant="primary" onClick={openSt}>
          打开 ST 编辑器
        </Button>
        <Button
          size="sm"
          onClick={() => {
            projectStore.dispatch({ type: 'pou/setBodyKind', pouId: pou.id, bodyKind: 'ld' });
            toast('success', '已切回梯形图体（ST 代码保留）');
          }}
          disabled={locked || pou.rungs.length === 0}
          title={pou.rungs.length === 0 ? '没有保留的梯级，无法切回梯形图' : '切回梯形图体'}
        >
          切回梯形图体
        </Button>
      </div>
    </div>
  );
  return (
    <Panel
      className="lm-panel--ladder"
      title="梯形图编辑"
      hint={`${pou.name} · ${rungs.length} 个梯级 · ${ruleHint}`}
      actions={
        <>
          {status === 'running' && activeIndex >= 0 ? (
            <Badge tone="primary">扫描头 {pou.name} 梯级 {activeIndex + 1}</Badge>
          ) : null}
          {status === 'paused' && simPouName ? <Badge tone="outline">当前 {simPouName}</Badge> : null}
          <Badge tone={locked ? 'warning' : 'neutral'}>{locked ? `运行中 · 结构锁定` : SIM_STATUS_LABELS[status]}</Badge>
        </>
      }
      footer={
        <div className="lm-ladder__status">
          <span>
            {pou.name} · 已选梯级：
            {rung ? `${rung.order}. ${rung.comment || '（未命名）'}` : '未选择'}
            {element
              ? ` · 元件 ${element.kind === 'CALL' ? `${element.call?.instance || '未声明'} : ${element.call?.fbType ?? 'FB'}` : element.address ? format(element.address) : '互锁标注'}`
              : ''}
          </span>
          <span className="lm-ladder__status-right">
            {locked
              ? '运行中禁止结构编辑，请先暂停或复位'
              : tab === 'fbd'
                ? 'FBD：点击块定位梯级；可改 FB 引脚 / 删除块，自由布线未实现'
                : tab === 'il'
                  ? 'IL 只读：编辑请用 LD 或 ST'
                  : tab === 'st'
                    ? 'ST 编辑器：改完自动保存，编译错误在下方列表'
                    : '点击元件可改地址 / 类型 / 并联 / 互锁'}
          </span>
        </div>
      }
    >
      <div className="lm-ladder">
        <PouBar locked={locked} />

        <div className="lm-ladder__tabs" role="tablist" aria-label="编辑视图">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'ladder'}
            className={`lm-ladder__tab${tab === 'ladder' ? ' is-active' : ''}`}
            onClick={() => setTab('ladder')}
            data-tab="ladder"
          >
            梯形图
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'st'}
            className={`lm-ladder__tab${tab === 'st' ? ' is-active' : ''}`}
            onClick={() => setTab('st')}
            data-tab="st"
          >
            ST {pou.bodyKind === 'st' ? '●' : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'fbd'}
            className={`lm-ladder__tab${tab === 'fbd' ? ' is-active' : ''}`}
            onClick={() => setTab('fbd')}
            data-tab="fbd"
            title="功能块图：同一项目模型的自动布局视图（只读渲染 + 有限编辑）"
          >
            FBD
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'il'}
            className={`lm-ladder__tab${tab === 'il' ? ' is-active' : ''}`}
            onClick={() => setTab('il')}
            data-tab="il"
            title="指令表语言（IL）：只读，编辑请用 LD 或 ST"
          >
            IL
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="lm-ladder__tab lm-ladder__tab--disabled"
            data-tab="sfc"
            disabled
            aria-disabled="true"
            aria-label="SFC 未实现，不做占位图"
            title="SFC 未实现，不做占位图（本版本不提供顺序功能图）"
          >
            SFC（未实现）
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'vars'}
            className={`lm-ladder__tab${tab === 'vars' ? ' is-active' : ''}`}
            onClick={() => setTab('vars')}
            data-tab="localvars"
          >
            局部变量 {pou.variables.length}
          </button>
        </div>

        {tab === 'vars' ? (
          <Suspense fallback={<PanelSkeleton rows={5} label="正在加载局部变量…" />}>
            <LocalVariableTable pou={pou} locked={locked} />
          </Suspense>
        ) : tab === 'st' ? (
          <Suspense fallback={<PanelSkeleton rows={6} label="正在加载 ST 编辑器…" />}>
            <StEditor pou={pou} locked={locked} onBodyKindChange={(kind) => setTab(kind === 'st' ? 'st' : 'ladder')} />
          </Suspense>
        ) : tab === 'il' ? (
          <Suspense fallback={<p className="lm-ladder__hint">正在加载 IL 视图…</p>}>
            <IlView pou={pou} project={project} />
          </Suspense>
        ) : tab === 'fbd' ? (
          pou.bodyKind === 'st'
            ? stBodyNotice(
                '当前 POU 体是 ST，FBD 显示的是保留的梯形图体',
                `${pou.name} 由 ST 源码编译；FBD 是梯形图体的图形化渲染（${pou.rungs.length} 个梯级），不参与编译。` +
                  '切回梯形图体后 FBD 与 LD 会同步更新，ST 代码不会被删除。',
                () => setTab('st'),
              )
            : (
              <Suspense fallback={<p className="lm-ladder__hint">正在加载 FBD 视图…</p>}>
                <FbdView
                  pou={pou}
                  locked={locked}
                  selectedElementId={selectedElementId}
                  onSelectElement={selectFromFbd}
                  onLocate={locateInLadder}
                />
              </Suspense>
            )
        ) : pou.bodyKind === 'st' ? (
          stBodyNotice(
            '当前 POU 体是 ST',
            `${pou.name} 由 ST 源码编译；梯形图视图仅保留转换前的梯级（${pou.rungs.length} 个），不参与编译。切回梯形图体不会删除 ST 代码。`,
            () => setTab('st'),
          )
        ) : (
          <>
            <div className="lm-ladder__toolbar">
              <div className="lm-ladder__toolbar-row">
                <Button size="sm" onClick={addRung} disabled={locked || rungs.length >= LIMITS.maxRungs}>
                  ＋ 梯级
                </Button>
                <Button
                  size="sm"
                  onClick={() => insertRung(currentRungId, 'after')}
                  disabled={locked || rungs.length >= LIMITS.maxRungs}
                  title="在选中梯级之后插入空梯级"
                >
                  ＋ 插入
                </Button>
                <Button
                  size="sm"
                  onClick={() => (rung ? duplicateRung(rung.id) : undefined)}
                  disabled={locked || !rung || rungs.length >= LIMITS.maxRungs}
                  title="复制选中梯级（含元件与并联结构）"
                >
                  复制
                </Button>
                <Button size="sm" onClick={() => (rung ? deleteRung(rung.id) : undefined)} disabled={locked || !rung || rungs.length <= 1}>
                  删除
                </Button>
                <Button size="sm" onClick={() => (rung ? moveRung(rung.id, -1) : undefined)} disabled={locked || !rung}>
                  ↑ 上移
                </Button>
                <Button size="sm" onClick={() => (rung ? moveRung(rung.id, 1) : undefined)} disabled={locked || !rung}>
                  ↓ 下移
                </Button>
                <Button size="sm" variant="danger" onClick={clearRungs} disabled={locked} title="清空当前 POU 的全部梯级（变量表保留）">
                  清空
                </Button>
                <span className="lm-ladder__toolbar-hint">
                  {locked ? '运行中结构锁定' : `${pou.name} · 上限 ${LIMITS.maxRungs} 梯级 × ${LIMITS.maxElementsPerRung} 元件 · 编辑即自动保存`}
                </span>
              </div>
              <ElementPalette disabled={locked} onInsert={insertElement} />
            </div>

            <RungList
              pouId={pou.id}
              selectedRungId={rung?.id ?? null}
              selectedElementId={selectedElementId}
              locked={locked}
              onSelectRung={selectRung}
              onSelectElement={(rungId, elementId) => {
                selectRung(rungId);
                setSelectedElementId(elementId);
              }}
            />

            {rung && element ? (
              <Suspense fallback={<PanelSkeleton rows={4} label="正在加载元件检视器…" className="lm-inspector" />}>
                <ElementInspector rung={rung} element={element} locked={locked} onClose={() => setSelectedElementId(null)} />
              </Suspense>
            ) : (
              <p className="lm-ladder__hint">
                点击任意元件查看地址与说明；用上方元件库插入触点、线圈、TON、功能块调用或互锁标注。
              </p>
            )}

            {status === 'paused' && traceEntries.length > 0 ? (
              <div className="lm-calltrace" data-trace-count={traceEntries.length}>
                <div className="lm-calltrace__head">
                  <span className="lm-calltrace__title">调用轨迹（单步）</span>
                  <span className="lm-calltrace__meta">
                    {traceEntries.length} 次调用 / {visitedPous.join(' → ')}
                  </span>
                  {lastTrace ? (
                    <Badge tone="primary">
                      当前 {lastTrace.pouName}
                      {lastTrace.kind === 'call' ? ` → ${lastTrace.target}` : lastTrace.kind === 'return' ? ` ← ${lastTrace.target}` : ''}
                    </Badge>
                  ) : null}
                </div>
                <ol className="lm-calltrace__list">
                  {traceEntries.slice(-8).map((entry, index) => (
                    <li key={`${entry.kind}-${entry.pouId}-${entry.rungId ?? ''}-${index}`} className="lm-calltrace__item">
                      <span className={`lm-calltrace__kind is-${entry.kind}`}>{entry.kind === 'call' ? '进入' : '返回'}</span>
                      {entry.pouName} 第 {entry.rungOrder ?? '?'} 梯级 · {entry.target}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Panel>
  );
}

export default LadderEditorPanel;
