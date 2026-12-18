import { Fragment } from 'react';
import type { LadderElement, Rung, SimTimerRuntime } from '../../types';
import { ELEMENT_GLYPHS, ELEMENT_KIND_LABELS } from '../../constants/addresses';
import { projectStore } from '../../store/projectStore';
import { formatDuration } from '../../utils/time';
import { toPercent } from '../../utils/format';

interface Stage {
  key: string;
  kind: 'single' | 'group';
  elements: LadderElement[];
}

/** 把元件序列切成「串联元件 / 并联组」两类渲染单元 */
function buildStages(elements: LadderElement[]): Stage[] {
  const stages: Stage[] = [];
  let cursor = 0;
  while (cursor < elements.length) {
    const element = elements[cursor];
    if (element.parallelGroup) {
      const groupId = element.parallelGroup;
      const group: LadderElement[] = [];
      let scan = cursor;
      while (scan < elements.length && elements[scan].parallelGroup === groupId) {
        group.push(elements[scan]);
        scan += 1;
      }
      stages.push({ key: `group-${groupId}-${cursor}`, kind: 'group', elements: group });
      cursor = scan;
      continue;
    }
    stages.push({ key: element.id, kind: 'single', elements: [element] });
    cursor += 1;
  }
  return stages;
}

function stageConductive(stage: Stage, elementStates: Record<string, boolean>): boolean {
  if (stage.kind === 'group') {
    return stage.elements.some((element) => Boolean(elementStates[element.id]));
  }
  const element = stage.elements[0];
  if (element.kind === 'TON' || element.kind === 'INTERLOCK') return true;
  return Boolean(elementStates[element.id]);
}

interface ElementNodeProps {
  element: LadderElement;
  energized: boolean;
  selected: boolean;
  names: Record<string, string>;
  timer?: SimTimerRuntime;
  onSelect: () => void;
}

function ElementNode({ element, energized, selected, names, timer, onSelect }: ElementNodeProps) {
  const address = element.address;
  const isInterlock = element.kind === 'INTERLOCK';
  const name = isInterlock ? element.interlock?.note ?? '互锁标注' : names[address] ?? '';
  const classes = [
    'lm-el',
    `lm-el--${element.kind.toLowerCase()}`,
    energized ? 'is-active' : '',
    selected ? 'is-selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      className={classes}
      data-address={address || undefined}
      aria-pressed={selected}
      aria-label={`${ELEMENT_KIND_LABELS[element.kind]} ${isInterlock ? element.interlock?.targetAddress ?? '' : address} ${
        energized ? '得电' : '未得电'
      }`}
      title={`${ELEMENT_KIND_LABELS[element.kind]} ${isInterlock ? `互锁 ${element.interlock?.targetAddress ?? ''}` : address}${
        name ? ` · ${name}` : ''
      }${element.kind === 'TON' && element.presetMs ? ` · 预设 ${formatDuration(element.presetMs)}` : ''}`}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
    >
      <span className="lm-el__glyph" aria-hidden="true">
        {ELEMENT_GLYPHS[element.kind]}
      </span>
      {isInterlock ? (
        <span className="lm-el__addr">互锁 {element.interlock?.targetAddress ?? ''}</span>
      ) : (
        <span className="lm-el__addr">{address}</span>
      )}
      {element.kind === 'TON' && timer ? (
        <span className="lm-el__timer">
          <span className="lm-el__timer-track" aria-hidden="true">
            <span
              className={`lm-el__timer-fill${timer.done ? ' is-done' : ''}`}
              style={{ width: `${toPercent(timer.elapsedMs, timer.presetMs)}%` }}
            />
          </span>
          <span className="lm-el__timer-text">
            {timer.done ? '已完成' : `${formatDuration(timer.remainMs)}`}
          </span>
        </span>
      ) : null}
    </button>
  );
}

interface RungRowProps {
  rung: Rung;
  index: number;
  selected: boolean;
  active: boolean;
  energized: boolean;
  elementStates: Record<string, boolean>;
  timers: SimTimerRuntime[];
  names: Record<string, string>;
  selectedElementId: string | null;
  /** 运行中禁止结构编辑（删除 / 移动） */
  locked: boolean;
  onSelectRung: () => void;
  onSelectElement: (elementId: string) => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
}

/** 单个梯级：序号 + 可编辑注释 + 串联/并联元件 + 行内操作 */
export function RungRow({
  rung,
  index,
  selected,
  active,
  energized,
  elementStates,
  timers,
  names,
  selectedElementId,
  locked,
  onSelectRung,
  onSelectElement,
  onDelete,
  onMove,
}: RungRowProps) {
  const stages = buildStages(rung.elements);
  const hasGroup = rung.elements.some((element) => element.group);
  const parallelGroups = new Set(rung.elements.map((element) => element.parallelGroup).filter(Boolean)).size;

  let prefix = true;
  const wires = stages.map((stage) => {
    const before = prefix;
    prefix = prefix && stageConductive(stage, elementStates);
    return before;
  });
  const tailActive = prefix;

  const timerOf = (element: LadderElement): SimTimerRuntime | undefined =>
    timers.find((timer) => timer.elementId === element.id) ?? timers.find((timer) => timer.address === element.address);

  return (
    <div
      className={`lm-rung${selected ? ' is-selected' : ''}${active ? ' is-active' : ''}${
        rung.disabled ? ' is-disabled' : ''
      }`}
      data-energized={energized ? 'true' : 'false'}
      onClick={onSelectRung}
    >
      <div className="lm-rung__meta">
        <span className="lm-rung__index">{index + 1}</span>
        <input
          className="lm-rung__comment"
          value={rung.comment}
          aria-label={`梯级 ${index + 1} 注释`}
          onChange={(event) =>
            projectStore.dispatch({
              type: 'rung/update',
              rungId: rung.id,
              patch: { comment: event.target.value },
            })
          }
          onClick={(event) => event.stopPropagation()}
        />
        {hasGroup ? <span className="lm-rung__tag">互锁组</span> : null}
        {parallelGroups > 0 ? <span className="lm-rung__tag lm-rung__tag--parallel">并联 {parallelGroups}</span> : null}
        {energized ? <span className="lm-rung__tag lm-rung__tag--on">导通</span> : null}
        <div className="lm-rung__actions">
          <button
            type="button"
            className="lm-rung__action"
            aria-label={`上移梯级 ${index + 1}`}
            disabled={locked}
            title={locked ? '请先暂停或复位再调整顺序' : '上移'}
            onClick={(event) => {
              event.stopPropagation();
              onMove(-1);
            }}
          >
            ↑
          </button>
          <button
            type="button"
            className="lm-rung__action"
            aria-label={`下移梯级 ${index + 1}`}
            disabled={locked}
            title={locked ? '请先暂停或复位再调整顺序' : '下移'}
            onClick={(event) => {
              event.stopPropagation();
              onMove(1);
            }}
          >
            ↓
          </button>
          <button
            type="button"
            className="lm-rung__action lm-rung__action--danger"
            aria-label={`删除梯级 ${index + 1}`}
            disabled={locked}
            title={locked ? '请先暂停或复位再删除梯级' : '删除梯级'}
            onClick={(event) => {
              event.stopPropagation();
              onDelete();
            }}
          >
            删除
          </button>
        </div>
      </div>

      <div className="lm-rung__circuit">
        <span className="lm-rung__rail" aria-hidden="true" />
        {stages.length === 0 ? <span className="lm-rung__empty">空梯级：从上方元件库插入触点 / 线圈</span> : null}
        {stages.map((stage, stageIndex) => (
          <Fragment key={stage.key}>
            <span className={`lm-rung__wire${wires[stageIndex] ? ' is-active' : ''}`} aria-hidden="true" />
            {stage.kind === 'single' ? (
              <ElementNode
                element={stage.elements[0]}
                energized={Boolean(elementStates[stage.elements[0].id])}
                selected={stage.elements[0].id === selectedElementId}
                names={names}
                timer={timerOf(stage.elements[0])}
                onSelect={() => onSelectElement(stage.elements[0].id)}
              />
            ) : (
              <span className="lm-stage" role="group" aria-label="并联支路">
                {stage.elements.map((element) => (
                  <span key={element.id} className="lm-branch">
                    <ElementNode
                      element={element}
                      energized={Boolean(elementStates[element.id])}
                      selected={element.id === selectedElementId}
                      names={names}
                      timer={timerOf(element)}
                      onSelect={() => onSelectElement(element.id)}
                    />
                  </span>
                ))}
              </span>
            )}
          </Fragment>
        ))}
        <span className={`lm-rung__wire${tailActive ? ' is-active' : ''}`} aria-hidden="true" />
        <span className="lm-rung__rail lm-rung__rail--right" aria-hidden="true" />
      </div>
    </div>
  );
}

export default RungRow;
