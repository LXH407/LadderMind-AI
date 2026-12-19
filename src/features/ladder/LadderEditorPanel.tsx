import { useState } from 'react';
import type { ElementKind, MathOperator } from '../../types';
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
import ElementInspector from './ElementInspector';
import ElementPalette from './ElementPalette';
import RungList from './RungList';

/** 左窗口：梯形图行式编辑器（桌面与移动端共用同一套数据与 store） */
export function LadderEditorPanel() {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const selectedRungId = useStoreSelector(projectStore, (state) => state.selectedRungId);
  const status = useStoreSelector(simStore, (state) => state.status);
  const activeRungId = useStoreSelector(simStore, (state) => state.activeRungId);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const format = useFormatAddress();
  // 编辑期规则检查：300ms 防抖，只做计数提示，不阻塞输入也不写项目
  const ruleSummary = useRuleSummary(project);
  const ruleHint = ruleSummary.checking
    ? '规则检查中…'
    : ruleSummary.count === 0
      ? '规则通过'
      : `规则 ${ruleSummary.count} 条`;

  const locked = status === 'running';
  const rung = project.rungs.find((item) => item.id === selectedRungId) ?? project.rungs[0] ?? null;
  const element = rung?.elements.find((item) => item.id === selectedElementId) ?? null;
  const activeIndex = project.rungs.findIndex((item) => item.id === activeRungId);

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

  return (
    <Panel
      className="lm-panel--ladder"
      title="梯形图编辑"
      hint={`${project.rungs.length} 个梯级 · ${ruleHint}`}
      actions={
        <>
          {activeIndex >= 0 && status === 'running' ? (
            <Badge tone="primary">
              扫描头 梯级 {activeIndex + 1}
            </Badge>
          ) : null}
          <Badge tone={locked ? 'warning' : 'neutral'}>{locked ? `运行中 · 结构锁定` : SIM_STATUS_LABELS[status]}</Badge>
        </>
      }
      footer={
        <div className="lm-ladder__status">
          <span>
            已选梯级：
            {rung ? `${rung.order}. ${rung.comment || '（未命名）'}` : '未选择'}
            {element ? ` · 元件 ${element.address ? format(element.address) : '互锁标注'}` : ''}
          </span>
          <span className="lm-ladder__status-right">
            {locked ? '运行中禁止结构编辑，请先暂停或复位' : '点击元件可改地址 / 类型 / 并联 / 互锁'}
          </span>
        </div>
      }
    >
      <div className="lm-ladder">
        <div className="lm-ladder__toolbar">
          <div className="lm-ladder__toolbar-row">
            <Button size="sm" onClick={addRung} disabled={locked || project.rungs.length >= LIMITS.maxRungs}>
              ＋ 梯级
            </Button>
            <Button
              size="sm"
              onClick={() => insertRung(rung?.id ?? null, 'after')}
              disabled={locked || project.rungs.length >= LIMITS.maxRungs}
              title="在选中梯级之后插入空梯级"
            >
              ＋ 插入
            </Button>
            <Button
              size="sm"
              onClick={() => (rung ? duplicateRung(rung.id) : undefined)}
              disabled={locked || !rung || project.rungs.length >= LIMITS.maxRungs}
              title="复制选中梯级（含元件与并联结构）"
            >
              复制
            </Button>
            <Button
              size="sm"
              onClick={() => (rung ? deleteRung(rung.id) : undefined)}
              disabled={locked || !rung || project.rungs.length <= 1}
            >
              删除
            </Button>
            <Button size="sm" onClick={() => (rung ? moveRung(rung.id, -1) : undefined)} disabled={locked || !rung}>
              ↑ 上移
            </Button>
            <Button size="sm" onClick={() => (rung ? moveRung(rung.id, 1) : undefined)} disabled={locked || !rung}>
              ↓ 下移
            </Button>
            <Button size="sm" variant="danger" onClick={clearRungs} disabled={locked} title="清空全部梯级（变量表保留）">
              清空
            </Button>
            <span className="lm-ladder__toolbar-hint">
              {locked
                ? '运行中结构锁定'
                : `上限 ${LIMITS.maxRungs} 梯级 × ${LIMITS.maxElementsPerRung} 元件 · 编辑即自动保存`}
            </span>
          </div>
          <ElementPalette disabled={locked} onInsert={insertElement} />
        </div>

        <RungList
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
          <ElementInspector
            rung={rung}
            element={element}
            locked={locked}
            onClose={() => setSelectedElementId(null)}
          />
        ) : (
          <p className="lm-ladder__hint">
            点击任意元件查看地址与说明；用上方元件库插入触点、线圈、TON 或互锁标注。
          </p>
        )}
      </div>
    </Panel>
  );
}

export default LadderEditorPanel;
