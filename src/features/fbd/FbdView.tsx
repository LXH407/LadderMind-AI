/**
 * FBD 视图（第一版）：自动布局渲染 + 有限编辑。
 *
 * 三种语言视图的关系（界面里也写明，避免误解）：
 * FBD 不是独立模型，它就是同一份 `Pou.rungs` 的第三个渲染；所有修改都通过
 * `element/update` / `element/delete` 落到项目模型，因此 LD / ST / FBD 永远一致。
 *
 * 第一版允许的编辑：
 * - 修改 FB 调用块的引脚绑定（inputs / outputs）；
 * - 删除单个块（带确认，落成元件删除，LD 视图同步消失）。
 * 明确**未实现**：自由拉线重连、新增块、拖拽改拓扑——画布不提供端口拖拽。
 */
import { useMemo, useState } from 'react';
import type { LadderElement, Pou } from '../../types';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import { projectStore } from '../../store/projectStore';
import { toast } from '../../store/actions';
import { useFormatAddress } from '../../hooks/useAddressDisplay';
import { useStoreSelector } from '../../store/hooks';
import { FbdCanvas } from './FbdCanvas';
import { callPins, measureLayout, type FbdBlock } from './layout';
import './fbd.css';

interface FbdViewProps {
  pou: Pou;
  locked: boolean;
  selectedElementId: string | null;
  onSelectElement: (rungId: string, elementId: string) => void;
  onLocate: (rungId: string, elementId: string) => void;
}

export function FbdView({ pou, locked, selectedElementId, onSelectElement, onLocate }: FbdViewProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const format = useFormatAddress();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  const names = useMemo(() => {
    const map: Record<string, string> = {};
    project.variables.forEach((variable) => {
      map[variable.address] = variable.name;
    });
    return map;
  }, [project.variables]);

  const { layout, layoutMs } = useMemo(
    () =>
      measureLayout(pou.rungs, {
        project,
        formatAddress: format,
        nameOf: (address) => names[address] ?? '',
      }),
    [pou.rungs, project, format, names],
  );

  const block = useMemo(() => {
    const all = layout.rungs.flatMap((rung) => rung.blocks);
    if (selectedBlockId) {
      const hit = all.find((item) => item.id === selectedBlockId);
      if (hit) return hit;
    }
    return selectedElementId ? all.find((item) => item.elementId === selectedElementId) ?? null : null;
  }, [layout, selectedBlockId, selectedElementId]);

  const element: LadderElement | null = block?.elementId
    ? pou.rungs.flatMap((rung) => rung.elements).find((item) => item.id === block.elementId) ?? null
    : null;
  const rung = block?.elementId ? pou.rungs.find((item) => item.id === block.rungId) ?? null : null;

  const selectBlock = (next: FbdBlock) => {
    setSelectedBlockId(next.id);
    if (next.elementId) onSelectElement(next.rungId, next.elementId);
  };

  const updatePin = (direction: 'inputs' | 'outputs', name: string, value: string) => {
    if (!element || element.kind !== 'CALL' || !element.call || !rung) return;
    projectStore.dispatch({
      type: 'element/update',
      rungId: rung.id,
      elementId: element.id,
      patch: {
        call: {
          ...element.call,
          [direction]: { ...element.call[direction], [name]: value },
        },
      },
    });
  };

  const deleteBlock = () => {
    if (!element || !rung) return;
    if (locked) {
      toast('warning', '运行中禁止结构编辑，请先暂停');
      return;
    }
    if (confirming !== element.id) {
      setConfirming(element.id);
      return;
    }
    projectStore.dispatch({ type: 'element/delete', rungId: rung.id, elementId: element.id });
    setConfirming(null);
    setSelectedBlockId(null);
    if (rung.elements.length === 1) {
      toast('warning', `已删除梯级 ${rung.order} 的唯一块：该梯级现在为空，编译会报 E1002（梯级缺少写入元件），请在梯形图里补充元件`);
      return;
    }
    toast('success', `已删除块 ${block?.title ?? ''}，梯形图已同步`);
  };

  return (
    <div className="lm-fbd" data-fbd-pou={pou.name}>
      <div className="lm-fbd__head">
        <div className="lm-fbd__head-stats">
          <span className="lm-fbd__stat" data-fbd-blocks={layout.stats.blocks}>
            块 {layout.stats.blocks}
          </span>
          <span className="lm-fbd__stat" data-fbd-element-blocks={layout.stats.elementBlocks} data-fbd-elements={layout.stats.elements}>
            元件块 {layout.stats.elementBlocks} / 元件 {layout.stats.elements}
          </span>
          <span className="lm-fbd__stat" data-fbd-junctions={layout.stats.junctions}>
            OR 汇合 {layout.stats.junctions}
          </span>
          <span className="lm-fbd__stat" data-layout-ms={layoutMs.toFixed(1)}>
            布局 {layoutMs.toFixed(1)}ms
          </span>
        </div>
        <p className="lm-fbd__notice" data-fbd-notice>
          FBD 是同一项目模型的第三个视图（与 LD / ST 共用同一份梯级与编译源），不是独立模型；修改经现有项目模型落地，三种视图始终一致。
          <strong> 自由拉线重连未实现</strong>：可改 FB 引脚、可删除块，不能拖动端口改接线。
        </p>
      </div>

      {layout.warnings.length > 0 ? (
        <ul className="lm-fbd__warnings" data-fbd-warnings={layout.warnings.length}>
          {layout.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      <FbdCanvas layout={layout} selectedElementId={selectedElementId} onSelectBlock={selectBlock} />

      <div className="lm-fbd__inspector" data-fbd-inspector>
        {block ? (
          <>
            <div className="lm-fbd__inspector-head">
              <Badge tone={block.kind === 'or' ? 'primary' : 'neutral'}>{block.operator}</Badge>
              <span className="lm-fbd__inspector-title">{block.title}</span>
              {block.subtitle ? <span className="lm-fbd__inspector-sub">{block.subtitle}</span> : null}
              <span className="lm-fbd__inspector-meta">
                {rung ? `梯级 ${rung.order} · ${rung.comment || '未命名'}` : '汇合块（无单个元件）'}
              </span>
              <div className="lm-fbd__inspector-actions">
                {rung && element ? (
                  <Button size="sm" variant="primary" onClick={() => onLocate(rung.id, element.id)}>
                    在梯形图中定位
                  </Button>
                ) : null}
                {element ? (
                  <Button size="sm" variant="danger" onClick={deleteBlock} disabled={locked}>
                    {confirming === element.id ? '确认删除？' : '删除该块'}
                  </Button>
                ) : null}
                {confirming === element?.id ? (
                  <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                    取消
                  </Button>
                ) : null}
              </div>
            </div>

            {element && rung && rung.elements.length === 1 ? (
              <p className="lm-fbd__inspector-hint" data-fbd-last-block>
                这是梯级 {rung.order} 唯一的块：删除后梯级为空，编译会报 E1002（梯级缺少写入元件）。
              </p>
            ) : null}

            {element?.kind === 'CALL' && element.call ? (
              <div className="lm-fbd__pins-editor">
                <div className="lm-fbd__pins-title">
                  FB 引脚绑定 · {element.call.fbType} / {element.call.instance}
                  <span className="lm-fbd__pins-hint">
                    改这里等于改 LD 里的同一元件；输入 / 输出引脚取自 FB 定义（{callPins(project, element.call.fbType).length} 个）
                  </span>
                </div>
                <div className="lm-fbd__pins-grid">
                  {(['inputs', 'outputs'] as const).map((direction) =>
                    Object.entries(element.call![direction]).map(([name, value]) => (
                      <label key={`${direction}-${name}`} className="lm-fbd__pin-field">
                        <span className="lm-fbd__pin-name">
                          {name}
                          <em>{direction === 'inputs' ? '输入' : '输出'}</em>
                        </span>
                        <input
                          className="lm-fbd__pin-input"
                          value={value}
                          disabled={locked}
                          aria-label={`${element.call!.fbType} 引脚 ${name}`}
                          onChange={(event) => updatePin(direction, name, event.target.value)}
                        />
                      </label>
                    )),
                  )}
                </div>
                <p className="lm-fbd__pins-foot">
                  删除 FB 调用块用右上角「删除该块」（带确认）；自由布线、新增块未实现。
                </p>
              </div>
            ) : (
              <p className="lm-fbd__inspector-hint">
                {block.kind === 'or'
                  ? `OR 汇合块由 ${block.elementIds.length} 个并联触点自动生成：删掉支路触点后此块会自动消失，不能单独删除。`
                  : '点击画布中的块可选中；修改地址 / 类型请用梯形图的元件属性面板（FBD 第一版只开放 FB 引脚与删除）。'}
              </p>
            )}
          </>
        ) : (
          <p className="lm-fbd__inspector-hint">
            点击任意块查看来源梯级；选中触点后可「在梯形图中定位」。FBD 第一版允许改 FB 引脚绑定、删除单个块，不允许自由拉线重连。
          </p>
        )}
      </div>
    </div>
  );
}

export default FbdView;
