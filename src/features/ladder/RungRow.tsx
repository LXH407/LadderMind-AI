import { Fragment, memo } from 'react';
import type { LadderElement, Rung, SimCounterRuntime, SimTimerRuntime } from '../../types';
import { ELEMENT_GLYPHS, ELEMENT_KIND_LABELS } from '../../constants/addresses';
import { useFormatAddress } from '../../hooks/useAddressDisplay';
import { projectStore } from '../../store/projectStore';
import { formatDuration } from '../../utils/time';
import { toPercent } from '../../utils/format';
import { parseAddress } from '../../utils/address';

interface Stage {
  key: string;
  kind: 'single' | 'group';
  branches: LadderElement[][];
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
      const groupElements: LadderElement[] = [];
      let scan = cursor;
      while (scan < elements.length && elements[scan].parallelGroup === groupId) {
        groupElements.push(elements[scan]);
        scan += 1;
      }
      // 同一 parallelBranch 的元件在同一支路内串联
      const branchMap = new Map<string, LadderElement[]>();
      groupElements.forEach((groupElement, branchIndex) => {
        const key =
          groupElement.parallelBranch !== undefined ? `b${groupElement.parallelBranch}` : `i${branchIndex}`;
        const list = branchMap.get(key);
        if (list) list.push(groupElement);
        else branchMap.set(key, [groupElement]);
      });
      stages.push({
        key: `group-${groupId}-${cursor}`,
        kind: 'group',
        branches: Array.from(branchMap.values()),
        elements: groupElements,
      });
      cursor = scan;
      continue;
    }
    stages.push({ key: element.id, kind: 'single', branches: [[element]], elements: [element] });
    cursor += 1;
  }
  return stages;
}

function elementConductive(element: LadderElement, elementStates: Record<string, boolean>): boolean {
  if (
    element.kind === 'TON' ||
    element.kind === 'TOF' ||
    element.kind === 'TP' ||
    element.kind === 'TONR' ||
    element.kind === 'PID' ||
    element.kind === 'INTERLOCK' ||
    element.kind === 'MATH' ||
    element.kind === 'CALL'
  ) {
    return true;
  }
  return Boolean(elementStates[element.id]);
}

function stageConductive(stage: Stage, elementStates: Record<string, boolean>): boolean {
  if (stage.kind === 'single') return elementConductive(stage.elements[0], elementStates);
  return stage.branches.some((branch) =>
    branch.every((element) => elementConductive(element, elementStates)),
  );
}

interface ElementNodeProps {
  element: LadderElement;
  energized: boolean;
  selected: boolean;
  names: Record<string, string>;
  timer?: SimTimerRuntime;
  counter?: SimCounterRuntime;
  onSelect: () => void;
}

function ElementNode({ element, energized, selected, names, timer, counter, onSelect }: ElementNodeProps) {
  const format = useFormatAddress();
  const isInterlock = element.kind === 'INTERLOCK';
  const isCompare = element.kind === 'CMP';
  const isMath = element.kind === 'MATH';
  const isCounter = element.kind === 'CTU' || element.kind === 'CTD' || element.kind === 'CTUD';
  const isTimer =
    element.kind === 'TON' || element.kind === 'TOF' || element.kind === 'TP' || element.kind === 'TONR';
  const isCall = element.kind === 'CALL';
  /** 局部变量只有符号（FB 体内），不做地址格式化，避免把 startBtn 当作地址 */
  const isPlcAddress = Boolean(element.address) && Boolean(parseAddress(element.address));
  const compare = element.compare;
  const math = element.math;
  const unaryMath =
    math?.op === 'MOV' || math?.op === 'NEG' || math?.op === 'ABS' || math?.op === 'CONV';
  const label = isCall
    ? `${element.call?.instance || '未声明'} : ${element.call?.fbType ?? 'FB'}`
    : isCompare
    ? `${compare?.left ?? 'MW0'} ${compare?.op ?? '>='} ${compare?.right ?? '0'}`
    : isMath
      ? `${math?.dst ?? 'MW0'} := ${math?.a ?? '0'}${unaryMath ? '' : ` ${math?.op ?? 'ADD'} ${math?.b ?? '0'}`}`
      : element.kind === 'PID'
        ? `${format(element.address)} ${element.pid?.pv ?? 'IW0'}/SP${element.pid?.sp ?? 'MW0'}→${element.pid?.mv ?? 'QW0'}`
        : isPlcAddress
          ? format(element.address)
          : element.address;
  const interlockTarget = element.interlock?.targetAddress ? format(element.interlock.targetAddress) : '';
  const name = isInterlock
    ? element.interlock?.note ?? '互锁标注'
    : isCall
      ? element.comment ?? ''
      : names[element.address] ?? '';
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
      data-element-kind={element.kind}
      data-address={element.address || undefined}
      data-display-address={label || undefined}
      aria-pressed={selected}
      aria-label={`${ELEMENT_KIND_LABELS[element.kind]} ${isInterlock ? interlockTarget : label} ${
        energized ? '得电' : '未得电'
      }`}
      title={`${ELEMENT_KIND_LABELS[element.kind]} ${isInterlock ? `互锁 ${interlockTarget}` : label}${
        name ? ` · ${name}` : ''
      }${isTimer && element.presetMs ? ` · 预设 ${formatDuration(element.presetMs)}` : ''}`}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
    >
      <span className="lm-el__glyph" aria-hidden="true">
        {ELEMENT_GLYPHS[element.kind]}
      </span>
      {isInterlock ? (
        <span className="lm-el__addr">互锁 {interlockTarget}</span>
      ) : (
        <span className="lm-el__addr">{label}</span>
      )}
      {isCounter ? (
        <span className="lm-el__timer-text" data-counter-value={counter?.current ?? 0}>
          {counter?.current ?? 0}/{counter?.preset ?? 0}
        </span>
      ) : null}
      {isTimer && timer ? (
        <span className="lm-el__timer" data-timer-kind={timer.kind ?? element.kind}>
          <span className="lm-el__timer-track" aria-hidden="true">
            <span
              className={`lm-el__timer-fill${timer.done ? ' is-done' : ''}`}
              style={{ width: `${toPercent(timer.elapsedMs, timer.presetMs)}%` }}
            />
          </span>
          <span className="lm-el__timer-text">
            {timer.kind === 'TOF'
              ? timer.timing
                ? `延时 ${formatDuration(timer.remainMs)}`
                : timer.done
                  ? '输出中'
                  : '已断开'
              : timer.kind === 'TP'
                ? timer.done
                  ? `脉冲 ${formatDuration(timer.remainMs)}`
                  : `待触发 ${formatDuration(timer.presetMs)}`
                : timer.kind === 'TONR'
                  ? timer.reset
                    ? '复位中'
                    : timer.done
                      ? `已保持 ${formatDuration(timer.elapsedMs)}`
                      : timer.timing
                        ? `累计 ${formatDuration(timer.remainMs)}`
                        : `保持 ${formatDuration(timer.elapsedMs)}`
                  : timer.done
                    ? '已完成'
                    : formatDuration(timer.remainMs)}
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
  counters: SimCounterRuntime[];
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
function RungRowComponent({
  rung,
  index,
  selected,
  active,
  energized,
  elementStates,
  timers,
  counters,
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
  const branchCount = new Set(
    rung.elements
      .filter((element) => element.parallelGroup)
      .map((element, branchIndex) =>
        element.parallelBranch !== undefined ? `${element.parallelGroup}#${element.parallelBranch}` : `${element.parallelGroup}#i${branchIndex}`,
      ),
  ).size;

  let prefix = true;
  const wires = stages.map((stage) => {
    const before = prefix;
    prefix = prefix && stageConductive(stage, elementStates);
    return before;
  });
  const tailActive = prefix;

  const timerOf = (element: LadderElement): SimTimerRuntime | undefined =>
    timers.find((timer) => timer.elementId === element.id) ?? timers.find((timer) => timer.address === element.address);
  const counterOf = (element: LadderElement): SimCounterRuntime | undefined =>
    counters.find((item) => item.elementId === element.id) ?? counters.find((item) => item.address === element.address);

  // 支路内导线：串联链上「前面全部导通」才点亮
  const branchWires = new Map<string, boolean[]>();
  stages.forEach((stage) => {
    if (stage.kind !== 'group') return;
    stage.branches.forEach((branch, branchIndex) => {
      const flags: boolean[] = [];
      let accumulator = true;
      branch.forEach((element) => {
        flags.push(accumulator);
        accumulator = accumulator && elementConductive(element, elementStates);
      });
      branchWires.set(`${stage.key}-b${branchIndex}`, flags);
    });
  });

  return (
    <div
      className={`lm-rung${selected ? ' is-selected' : ''}${active ? ' is-active' : ''}${
        rung.disabled ? ' is-disabled' : ''
      }`}
      data-rung-id={rung.id}
      data-rung-order={index + 1}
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
        {parallelGroups > 0 ? (
          <span
            className="lm-rung__tag lm-rung__tag--parallel"
            title={`共 ${parallelGroups} 个并联组 / ${branchCount} 条支路（支路内可串联）`}
          >
            并联 {parallelGroups}
          </span>
        ) : null}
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
                counter={counterOf(stage.elements[0])}
                onSelect={() => onSelectElement(stage.elements[0].id)}
              />
            ) : (
              <span className="lm-stage" role="group" aria-label="并联支路">
                {stage.branches.map((branch, branchIndex) => (
                  <span key={`${stage.key}-b${branchIndex}`} className="lm-branch">
                    {branch.map((element, elementIndex) => (
                      <Fragment key={element.id}>
                        {elementIndex > 0 ? (
                          <span
                            className={`lm-branch__wire${
                              branchWires.get(`${stage.key}-b${branchIndex}`)?.[elementIndex] ? ' is-active' : ''
                            }`}
                            aria-hidden="true"
                          />
                        ) : null}
                        <ElementNode
                          element={element}
                          energized={Boolean(elementStates[element.id])}
                          selected={element.id === selectedElementId}
                          names={names}
                          timer={timerOf(element)}
                          counter={counterOf(element)}
                          onSelect={() => onSelectElement(element.id)}
                        />
                      </Fragment>
                    ))}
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

/**
 * 只在与本梯级相关的仿真切片变化时重渲染：
 * 64 梯级 × 16 元件时，扫描每帧只更新少数梯级，避免整表重绘。
 */
function areEqual(previous: RungRowProps, next: RungRowProps): boolean {
  if (
    previous.rung !== next.rung ||
    previous.index !== next.index ||
    previous.selected !== next.selected ||
    previous.active !== next.active ||
    previous.energized !== next.energized ||
    previous.selectedElementId !== next.selectedElementId ||
    previous.locked !== next.locked ||
    previous.names !== next.names ||
    previous.onSelectRung !== next.onSelectRung
  ) {
    return false;
  }
  for (const element of next.rung.elements) {
    if (Boolean(previous.elementStates[element.id]) !== Boolean(next.elementStates[element.id])) return false;
  }
  if (previous.timers !== next.timers) {
    for (const element of next.rung.elements) {
      if (
        element.kind !== 'TON' &&
        element.kind !== 'TOF' &&
        element.kind !== 'TP' &&
        element.kind !== 'TONR'
      ) {
        continue;
      }
      const before = previous.timers.find((timer) => timer.elementId === element.id || timer.address === element.address);
      const after = next.timers.find((timer) => timer.elementId === element.id || timer.address === element.address);
      if (before?.elapsedMs !== after?.elapsedMs || before?.done !== after?.done) return false;
    }
  }
  if (previous.counters !== next.counters) {
    for (const element of next.rung.elements) {
      if (element.kind !== 'CTU' && element.kind !== 'CTD' && element.kind !== 'CTUD') continue;
      const before = previous.counters.find(
        (counter) => counter.elementId === element.id || counter.address === element.address,
      );
      const after = next.counters.find(
        (counter) => counter.elementId === element.id || counter.address === element.address,
      );
      if (before?.current !== after?.current || before?.done !== after?.done) return false;
    }
  }
  return true;
}

export const RungRow = memo(RungRowComponent, areEqual);

export default RungRow;
