import { useEffect, useState } from 'react';
import type {
  CallSpec,
  CompareOperator,
  ElementKind,
  LadderElement,
  LocalVariable,
  MathOperator,
  PidSpec,
  Pou,
  Rung,
} from '../../types';
import {
  DEFAULT_ELEMENT_ADDRESS,
  DEFAULT_TIMER_PRESET,
  ELEMENT_KIND_LABELS,
  PRESET_SHORTCUTS,
} from '../../constants/addresses';
import { LIMITS } from '../../constants/limits';
import { useAddressConvention, useAddressPlaceholder, useFormatAddress } from '../../hooks/useAddressDisplay';
import { joinElementBranch } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { simStore } from '../../store/simStore';
import {
  COMPARE_OPERATORS,
  COMPARE_OPERATOR_LABELS,
  MATH_OPERATORS,
  MATH_OPERATOR_LABELS,
  isUnaryMathOperator,
  validateElementAddress,
  validateWordOperand,
  type WordOperandParsed,
} from '../../utils/address';
import { formatValue } from '../../utils/format';
import { formatDuration } from '../../utils/time';
import { BUILTIN_FB_NAMES, builtinFbType, defaultPinBindings } from '../../fblib';
import { findPouByRungId, getPous } from '../../project/pous';
import { buildProjectLayout } from '../../compiler/pouScope';
import { elementaryInfo, parseDesignator, resolveDesignator } from '../../compiler/dataTypes';

const KINDS: ElementKind[] = [
  'NO',
  'NC',
  'COIL',
  'SET',
  'RESET',
  'TON',
  'TOF',
  'TP',
  'TONR',
  'CTU',
  'CTD',
  'CTUD',
  'CMP',
  'MATH',
  'PID',
  'CALL',
  'INTERLOCK',
];

const TIMER_KINDS: ElementKind[] = ['TON', 'TOF', 'TP', 'TONR'];
const COUNTER_KINDS: ElementKind[] = ['CTU', 'CTD', 'CTUD'];

const DEFAULT_PID: PidSpec = {
  kp: 1,
  ki: 0,
  kd: 0,
  sampleMs: 200,
  outMin: 0,
  outMax: 100,
  pv: 'IW0',
  sp: 'MW0',
  mv: 'QW0',
  autoInput: '',
  manual: '0',
};

interface InspectorPin {
  name: string;
  direction: 'IN' | 'OUT';
  type: string;
}

/** FB 类型 → 引脚表（内建类型来自 fblib，用户 FB 用 VAR_INPUT / VAR_OUTPUT） */
function pinsOfType(fbType: string, pous: Pou[]): InspectorPin[] {
  const builtin = builtinFbType(fbType);
  if (builtin) return builtin.pins.map((pin) => ({ name: pin.name, direction: pin.direction, type: pin.type }));
  const userFb = pous.find((pou) => pou.kind === 'FUNCTION_BLOCK' && pou.name.toUpperCase() === fbType.toUpperCase());
  if (!userFb) return [];
  const pins: InspectorPin[] = [];
  for (const variable of userFb.variables) {
    if (variable.section === 'VAR_INPUT') pins.push({ name: variable.name, direction: 'IN', type: variable.type.toUpperCase() });
    else if (variable.section === 'VAR_OUTPUT') pins.push({ name: variable.name, direction: 'OUT', type: variable.type.toUpperCase() });
  }
  return pins;
}

interface ElementInspectorProps {
  rung: Rung;
  element: LadderElement;
  locked: boolean;
  onClose: () => void;
}

/** 元件检查器：地址 / 种类 / TON 预设 / 计数器 / 比较 / 运算 / 互锁 / 并联 / 顺序 / 删除 */
export function ElementInspector({ rung, element, locked, onClose }: ElementInspectorProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const values = useStoreSelector(simStore, (state) => state.values);
  const counters = useStoreSelector(simStore, (state) => state.counters);
  const pids = useStoreSelector(simStore, (state) => state.pids);
  const convention = useAddressConvention();
  const format = useFormatAddress();
  const placeholder = useAddressPlaceholder();
  const [address, setAddress] = useState(element.address ? format(element.address) : '');
  const [preset, setPreset] = useState(String(element.presetMs ?? 3000));
  const [interlockTarget, setInterlockTarget] = useState(
    element.interlock?.targetAddress ? format(element.interlock.targetAddress) : '',
  );
  const [interlockNote, setInterlockNote] = useState(element.interlock?.note ?? '互锁标注');
  const [counterPreset, setCounterPreset] = useState(
    String(element.counter?.preset ?? 10),
  );
  const [counterReset, setCounterReset] = useState(
    element.counter?.reset ? format(element.counter.reset) : '',
  );
  const [compareOp, setCompareOp] = useState<CompareOperator>(element.compare?.op ?? '>=');
  const [compareLeft, setCompareLeft] = useState(element.compare?.left ?? 'MW0');
  const [compareRight, setCompareRight] = useState(element.compare?.right ?? '10');
  const [mathOp, setMathOp] = useState<MathOperator>(element.math?.op ?? 'ADD');
  const [mathDst, setMathDst] = useState(element.math?.dst ?? 'MW1');
  const [mathA, setMathA] = useState(element.math?.a ?? 'MW0');
  const [mathB, setMathB] = useState(element.math?.b ?? '1');
  const [pidDraft, setPidDraft] = useState<Record<string, string>>({});

  const pous = getPous(project);
  const pou = findPouByRungId(project, rung.id) ?? pous[0];
  const localVariables: LocalVariable[] = pou.variables;
  const localNameSet = new Set(localVariables.map((variable) => variable.name.toUpperCase()));
  const localScope = buildProjectLayout(project).scopes.get(pou.id);

  /** 校验局部数组元素 / UDT 字段（buf[3]、recipe.temp），支持中文提示 */
  const localDesignatorCheck = (
    raw: string,
    expect: 'bool' | 'numeric',
  ): { ok: boolean; normalized: string; display: string; error?: string; parsed?: WordOperandParsed } | null => {
    const designator = parseDesignator(raw);
    if (!designator || designator.accesses.length === 0) return null;
    const variable = localVariables.find((item) => item.name.toUpperCase() === designator.root.toUpperCase());
    if (!variable) return null;
    const binding = localScope?.bindings.get(designator.root.toUpperCase());
    if (!binding || binding.kind === 'instance') {
      return { ok: false, normalized: raw.trim(), display: raw.trim(), error: `「${designator.root}」是功能块实例，不能按数组 / UDT 访问。请读实例引脚。` };
    }
    const resolved = resolveDesignator(
      binding.name,
      binding.dataType ?? elementaryInfo(binding.type),
      binding.array,
      designator,
    );
    if (resolved.error) {
      return { ok: false, normalized: raw.trim(), display: raw.trim(), error: `${resolved.error.code} ${resolved.error.message}` };
    }
    if (resolved.array) {
      return { ok: false, normalized: raw.trim(), display: raw.trim(), error: `「${raw}」指向整个数组，缺少下标。请写成「${raw}[${resolved.array.lower}]」。` };
    }
    if (resolved.type.kind === 'udt') {
      return { ok: false, normalized: raw.trim(), display: raw.trim(), error: `「${raw}」指向 UDT「${resolved.type.name}」整体。请继续写到具体字段，例如「${raw}.${resolved.type.order?.[0]?.name ?? '字段'}」。` };
    }
    if (resolved.dynamicIndex) {
      return { ok: false, normalized: raw.trim(), display: raw.trim(), error: `E6028 元件地址只支持常量下标（如 ${raw.replace(/\[[^\]]*\]/, '[0]')}）；变量下标请在 ST 体中使用。` };
    }
    if (expect === 'bool' && resolved.type.name !== 'BOOL') {
      return { ok: false, normalized: raw.trim(), display: raw.trim(), error: `「${raw}」类型为 ${resolved.type.name}。触点 / 线圈期望 BOOL。` };
    }
    if (expect === 'numeric' && resolved.type.name === 'BOOL') {
      return { ok: false, normalized: raw.trim(), display: raw.trim(), error: `「${raw}」类型为 BOOL。运算 / 比较期望 INT / DINT / REAL / TIME / WORD。` };
    }
    return { ok: true, normalized: raw.trim(), display: raw.trim(), error: undefined };
  };
  const isCall = element.kind === 'CALL';
  const callSpec: CallSpec = element.call ?? { instance: '', fbType: 'TON', inputs: {}, outputs: {} };
  const callPins = pinsOfType(callSpec.fbType, pous);
  const instanceOptions = localVariables.filter((variable) => variable.section !== 'VAR_TEMP');
  const fbTypeOptions = [
    ...BUILTIN_FB_NAMES,
    ...pous.filter((item) => item.kind === 'FUNCTION_BLOCK').map((item) => item.name),
  ];

  const pidValue = (element.pid ?? DEFAULT_PID) as PidSpec;
  const pidField = (key: keyof PidSpec): string => pidDraft[key] ?? String(pidValue[key] ?? '');
  const setPidField = (key: keyof PidSpec, value: string) =>
    setPidDraft((draft) => ({ ...draft, [key]: value }));

  useEffect(() => {
    setAddress(element.address ? format(element.address) : '');
    setPreset(String(element.presetMs ?? 3000));
    setInterlockTarget(element.interlock?.targetAddress ? format(element.interlock.targetAddress) : '');
    setInterlockNote(element.interlock?.note ?? '互锁标注');
    setCounterPreset(String(element.counter?.preset ?? 10));
    setCounterReset(element.counter?.reset ? format(element.counter.reset) : '');
    setCompareOp(element.compare?.op ?? '>=');
    setCompareLeft(element.compare?.left ?? 'MW0');
    setCompareRight(element.compare?.right ?? '10');
    setMathOp(element.math?.op ?? 'ADD');
    setMathDst(element.math?.dst ?? 'MW1');
    setMathA(element.math?.a ?? 'MW0');
    setMathB(element.math?.b ?? '1');
    setPidDraft({});
  }, [
    element.id,
    element.address,
    element.presetMs,
    element.interlock?.targetAddress,
    element.interlock?.note,
    element.counter?.preset,
    element.counter?.reset,
    element.compare?.op,
    element.compare?.left,
    element.compare?.right,
    element.math?.op,
    element.math?.dst,
    element.math?.a,
    element.math?.b,
    format,
  ]);

  const isInterlock = element.kind === 'INTERLOCK';
  const interlockCheck = validateElementAddress('NO', interlockTarget, convention);
  const isCounter = COUNTER_KINDS.includes(element.kind);
  const isTimer = TIMER_KINDS.includes(element.kind);
  const isCompare = element.kind === 'CMP';
  const isMath = element.kind === 'MATH';
  const isPid = element.kind === 'PID';
  const rawCheck = validateElementAddress(element.kind, address, convention);
  const addressDesignator = parseDesignator(address);
  const addressSymbol = Boolean(
    addressDesignator && localNameSet.has(addressDesignator.root.toUpperCase()),
  );
  const designatorCheck = localDesignatorCheck(address, 'bool');
  const declaredSymbol = addressSymbol && addressDesignator && addressDesignator.accesses.length === 0
    ? localVariables.find((variable) => variable.name.toUpperCase() === addressDesignator.root.toUpperCase())
    : undefined;
  const check = designatorCheck
    ? designatorCheck
    : addressSymbol
      ? { ok: true, normalized: declaredSymbol?.name ?? address.trim(), display: declaredSymbol?.name ?? address.trim(), error: undefined }
      : rawCheck;
  const variable = project.variables.find((item) => item.address === element.address.toUpperCase());
  const elementIndex = rung.elements.findIndex((item) => item.id === element.id);
  const isContact = element.kind === 'NO' || element.kind === 'NC' || element.kind === 'CMP';
  const previous = rung.elements[elementIndex - 1];
  const previousIsContact =
    previous?.kind === 'NO' || previous?.kind === 'NC' || previous?.kind === 'CMP';
  const canParallel = elementIndex > 0 && isContact && previousIsContact && !locked;
  const canJoinBranch = canParallel && Boolean(previous?.parallelGroup);

  const dispatchUpdate = (patch: Partial<LadderElement>) =>
    projectStore.dispatch({ type: 'element/update', rungId: rung.id, elementId: element.id, patch });

  const commitCall = (patch: Partial<CallSpec>) => dispatchUpdate({ call: { ...callSpec, ...patch } });

  const commitCallPin = (pin: InspectorPin, value: string) => {
    const next = pin.direction === 'IN'
      ? { ...callSpec.inputs, [pin.name]: value }
      : { ...callSpec.outputs, [pin.name]: value };
    commitCall(pin.direction === 'IN' ? { inputs: next } : { outputs: next });
  };

  const changeFbType = (fbType: string) => {
    const bindings = defaultPinBindings(fbType);
    commitCall({ fbType, inputs: bindings.inputs, outputs: bindings.outputs });
  };

  const commitAddress = () => {
    if (!check.ok) return;
    setAddress(check.display);
    if (check.normalized !== element.address) dispatchUpdate({ address: check.normalized });
  };

  const commitPreset = (raw: string) => {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    const clamped = Math.min(LIMITS.maxPresetMs, Math.max(LIMITS.minPresetMs, Math.round(value)));
    setPreset(String(clamped));
    dispatchUpdate({ presetMs: clamped });
  };

  /* ---------------- 计数器 ---------------- */
  const counterPresetNumber = Number(counterPreset);
  const presetIsNumber = /^[+-]?\d+$/.test(counterPreset.trim());
  const presetCheck: { ok: boolean; error?: string; parsed?: WordOperandParsed } = presetIsNumber
    ? Number.isInteger(counterPresetNumber) &&
      counterPresetNumber >= 0 &&
      counterPresetNumber <= LIMITS.maxCounterPreset
      ? { ok: true }
      : {
          ok: false,
          error: `预设值需要 0 ~ ${LIMITS.maxCounterPreset} 的整数，当前「${counterPreset}」超出范围`,
        }
    : localDesignatorCheck(counterPreset, 'numeric') ?? validateWordOperand(counterPreset, { allowConst: true, allowCounterCv: false });
  const resetCheck = counterReset.trim()
    ? localDesignatorCheck(counterReset, 'bool') ?? validateElementAddress('NO', counterReset, convention)
    : ({ ok: true, normalized: '', display: '' } as const);
  const counterRuntime = counters.find((item) => item.address === element.address);

  const commitCounter = (patch: { preset?: number | string; reset?: string }) => {
    const next = {
      preset: element.counter?.preset ?? 10,
      reset: element.counter?.reset ?? '',
      ...patch,
    };
    dispatchUpdate({ counter: next });
  };

  const commitCounterPreset = () => {
    if (!presetCheck.ok) return;
    if (presetIsNumber) {
      setCounterPreset(String(counterPresetNumber));
      commitCounter({ preset: counterPresetNumber });
    } else {
      const normalized = (presetCheck.parsed?.normalized ?? counterPreset).toUpperCase();
      setCounterPreset(normalized);
      commitCounter({ preset: normalized });
    }
  };

  const commitCounterReset = () => {
    if (!counterReset.trim()) {
      setCounterReset('');
      commitCounter({ reset: '' });
      return;
    }
    if (!resetCheck.ok) return;
    setCounterReset(format(resetCheck.normalized));
    commitCounter({ reset: resetCheck.normalized });
  };

  /* ---------------- 比较触点 ---------------- */
  const compareLeftCheck = localDesignatorCheck(compareLeft, 'numeric') ?? validateWordOperand(compareLeft, { allowConst: true });
  const compareRightCheck = localDesignatorCheck(compareRight, 'numeric') ?? validateWordOperand(compareRight, { allowConst: true });

  const commitCompare = (patch: Partial<{ op: CompareOperator; left: string; right: string }>) => {
    const next = {
      op: element.compare?.op ?? compareOp,
      left: element.compare?.left ?? compareLeft,
      right: element.compare?.right ?? compareRight,
      ...patch,
    };
    dispatchUpdate({ compare: next });
  };

  /* ---------------- 运算块 ---------------- */
  const mathDstCheck = localDesignatorCheck(mathDst, 'numeric') ?? validateWordOperand(mathDst, {
    allowConst: false,
    writable: true,
    allowCounterCv: false,
  });
  const mathACheck = localDesignatorCheck(mathA, 'numeric') ?? validateWordOperand(mathA, { allowConst: true });
  const mathBCheck = localDesignatorCheck(mathB, 'numeric') ?? validateWordOperand(mathB, { allowConst: true });

  const commitMath = (patch: Partial<{ op: MathOperator; dst: string; a: string; b: string }>) => {
    const next = {
      op: element.math?.op ?? mathOp,
      dst: element.math?.dst ?? mathDst,
      a: element.math?.a ?? mathA,
      b: element.math?.b ?? mathB,
      ...patch,
    };
    dispatchUpdate({ math: next });
  };

  /* ---------------- PID 功能块 ---------------- */
  const pidRuntime = pids.find((item) => item.address === element.address);
  const pidNumberFields: Array<{
    key: keyof PidSpec;
    label: string;
    min: number;
    max: number;
    step: number;
    hint: string;
  }> = [
    { key: 'kp', label: '比例系数 Kp', min: 0, max: 100000, step: 0.1, hint: '误差每 1 个单位贡献的输出的百分比' },
    { key: 'ki', label: '积分系数 Ki', min: 0, max: 100000, step: 0.01, hint: '每秒积分增益，消除稳态误差' },
    { key: 'kd', label: '微分系数 Kd', min: 0, max: 100000, step: 0.01, hint: '误差变化率的阻尼，抑制超调' },
    { key: 'sampleMs', label: '采样时间 Ts（ms）', min: 10, max: 60000, step: 10, hint: 'PID 采样周期，与扫描速度无关' },
    { key: 'outMin', label: '输出下限', min: -100000, max: 100000, step: 1, hint: 'MV 钳制下限（如 0）' },
    { key: 'outMax', label: '输出上限', min: -100000, max: 100000, step: 1, hint: 'MV 钳制上限（如 100）' },
  ];

  const pidNumberError = (key: keyof PidSpec, min: number, max: number): string | null => {
    const raw = pidField(key).trim();
    if (raw === '') return `请填写${key === 'sampleMs' ? '采样时间' : key}，不能为空`;
    const value = Number(raw);
    if (!Number.isFinite(value)) return `「${raw}」不是有效数字，请输入 ${min} ~ ${max} 的数值`;
    if (value < min || value > max) return `需要 ${min} ~ ${max} 的数值，当前「${raw}」超出范围`;
    return null;
  };

  const commitPidNumber = (key: keyof PidSpec, min: number, max: number) => {
    const raw = pidField(key).trim();
    if (pidNumberError(key, min, max)) return;
    const value = Number(raw);
    setPidDraft((draft) => ({ ...draft, [key]: String(value) }));
    const next = { ...pidValue, [key]: value } as PidSpec;
    if (next.outMin >= next.outMax) return;
    dispatchUpdate({ pid: next });
  };

  const pidOperandChecks = {
    pv: localDesignatorCheck(pidField('pv'), 'numeric') ?? validateWordOperand(pidField('pv'), { allowConst: true }),
    sp: localDesignatorCheck(pidField('sp'), 'numeric') ?? validateWordOperand(pidField('sp'), { allowConst: true }),
    mv: localDesignatorCheck(pidField('mv'), 'numeric') ?? validateWordOperand(pidField('mv'), { allowConst: false, writable: true, allowCounterCv: false }),
    manual: localDesignatorCheck(pidField('manual') || '0', 'numeric') ?? validateWordOperand(pidField('manual') || '0', { allowConst: true }),
    auto: pidField('autoInput').trim()
      ? localDesignatorCheck(pidField('autoInput'), 'bool') ?? validateElementAddress('NO', pidField('autoInput'), convention)
      : ({ ok: true, normalized: '', display: '' } as const),
  };

  const commitPidOperand = (key: 'pv' | 'sp' | 'mv' | 'manual' | 'autoInput') => {
    if (key === 'autoInput') {
      const raw = pidField('autoInput').trim();
      if (!raw) {
        setPidDraft((draft) => ({ ...draft, autoInput: '' }));
        dispatchUpdate({ pid: { ...pidValue, autoInput: '' } });
        return;
      }
      const check = pidOperandChecks.auto;
      if (!check.ok) return;
      setPidDraft((draft) => ({ ...draft, autoInput: format(check.normalized) }));
      dispatchUpdate({ pid: { ...pidValue, autoInput: check.normalized } });
      return;
    }
    const check =
      key === 'pv' ? pidOperandChecks.pv : key === 'sp' ? pidOperandChecks.sp : key === 'mv' ? pidOperandChecks.mv : pidOperandChecks.manual;
    if (!check.ok) return;
    const normalized = check.parsed?.normalized ?? pidField(key);
    setPidDraft((draft) => ({ ...draft, [key]: normalized }));
    dispatchUpdate({ pid: { ...pidValue, [key]: normalized } });
  };

  const title = isInterlock
    ? `互锁 ${element.interlock?.targetAddress ? format(element.interlock.targetAddress) : ''}`
    : isCompare
      ? `${compareLeft} ${compareOp} ${compareRight}`
      : isMath
        ? `${mathDst} := ${mathA}${isUnaryMathOperator(mathOp) ? '' : ` ${mathOp} ${mathB}`}`
        : isPid
          ? `${element.address} · PV ${pidValue.pv} / SP ${pidValue.sp} / MV ${pidValue.mv}`
          : isCall
            ? `${callSpec.instance || '（未声明实例）'} : ${callSpec.fbType}`
            : format(element.address);

  return (
    <section className="lm-inspector" aria-label="元件属性">
      <header className="lm-inspector__head">
        <span className="lm-inspector__title">
          {ELEMENT_KIND_LABELS[element.kind]} {title}
        </span>
        {variable ? <span className="lm-inspector__name">{variable.name}</span> : null}
        <button type="button" className="lm-inspector__close" aria-label="关闭元件属性" onClick={onClose}>
          ×
        </button>
      </header>

      <div className="lm-inspector__grid">
        <label className="lm-field">
          <span className="lm-field__label">元件类型</span>
          <select
            className="lm-field__control"
            value={element.kind}
            disabled={locked}
            onChange={(event) => {
              const kind = event.target.value as ElementKind;
              const nextCheck = validateElementAddress(kind, element.address);
              dispatchUpdate({
                kind,
                address: nextCheck.ok ? element.address : DEFAULT_ELEMENT_ADDRESS[kind],
                presetMs: TIMER_KINDS.includes(kind)
                  ? element.presetMs ?? DEFAULT_TIMER_PRESET[kind as 'TON' | 'TOF' | 'TP' | 'TONR']
                  : element.presetMs,
                resetInput: kind === 'TONR' ? element.resetInput ?? '' : element.resetInput,
                interlock:
                  kind === 'INTERLOCK'
                    ? element.interlock ?? { targetAddress: 'Y1', note: '互锁标注' }
                    : element.interlock,
                counter: COUNTER_KINDS.includes(kind)
                  ? element.counter ?? { preset: 10, reset: '' }
                  : element.counter,
                compare:
                  kind === 'CMP'
                    ? element.compare ?? { op: '>=', left: 'MW0', right: '10' }
                    : element.compare,
                math:
                  kind === 'MATH'
                    ? element.math ?? { op: 'ADD', dst: 'MW1', a: 'MW0', b: '1' }
                    : element.math,
                pid: kind === 'PID' ? element.pid ?? DEFAULT_PID : element.pid,
              });
            }}
          >
            {KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {ELEMENT_KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </label>

        {isInterlock ? (
          <>
            <label className="lm-field">
              <span className="lm-field__label">互锁对象</span>
              <input
                className={`lm-field__control${interlockCheck.ok ? '' : ' is-invalid'}`}
                value={interlockTarget}
                disabled={locked}
                placeholder={convention === 'iec' ? 'Q0.1' : 'Y1'}
                onChange={(event) => setInterlockTarget(event.target.value)}
                onBlur={() => {
                  if (!interlockCheck.ok) return;
                  setInterlockTarget(interlockCheck.display);
                  dispatchUpdate({
                    interlock: { targetAddress: interlockCheck.normalized, note: interlockNote || '互锁标注' },
                  });
                }}
              />
              {interlockCheck.ok ? null : <span className="lm-field__error">{interlockCheck.error}</span>}
            </label>
            <label className="lm-field">
              <span className="lm-field__label">说明</span>
              <input
                className="lm-field__control"
                value={interlockNote}
                disabled={locked}
                onChange={(event) => setInterlockNote(event.target.value)}
                onBlur={() =>
                  dispatchUpdate({
                    interlock: {
                      targetAddress: interlockCheck.ok ? interlockCheck.normalized : interlockTarget,
                      note: interlockNote || '互锁标注',
                    },
                  })
                }
              />
            </label>
          </>
        ) : isCompare ? (
          <>
            <label className="lm-field">
              <span className="lm-field__label">比较运算符</span>
              <select
                className="lm-field__control"
                value={compareOp}
                disabled={locked}
                onChange={(event) => {
                  const op = event.target.value as CompareOperator;
                  setCompareOp(op);
                  commitCompare({ op });
                }}
              >
                {COMPARE_OPERATORS.map((op) => (
                  <option key={op} value={op}>
                    {COMPARE_OPERATOR_LABELS[op]}
                  </option>
                ))}
              </select>
            </label>
            <label className="lm-field">
              <span className="lm-field__label">左操作数</span>
              <input
                className={`lm-field__control lm-field__control--mono${compareLeftCheck.ok ? '' : ' is-invalid'}`}
                value={compareLeft}
                disabled={locked}
                placeholder="MW0"
                onChange={(event) => setCompareLeft(event.target.value)}
                onBlur={() => {
                  if (!compareLeftCheck.ok) return;
                  const normalized = compareLeftCheck.parsed?.normalized ?? compareLeft;
                  setCompareLeft(normalized);
                  commitCompare({ left: normalized });
                }}
              />
              {compareLeftCheck.ok ? null : <span className="lm-field__error">{compareLeftCheck.error}</span>}
            </label>
            <label className="lm-field">
              <span className="lm-field__label">右操作数</span>
              <input
                className={`lm-field__control lm-field__control--mono${compareRightCheck.ok ? '' : ' is-invalid'}`}
                value={compareRight}
                disabled={locked}
                placeholder="10"
                onChange={(event) => setCompareRight(event.target.value)}
                onBlur={() => {
                  if (!compareRightCheck.ok) return;
                  const normalized = compareRightCheck.parsed?.normalized ?? compareRight;
                  setCompareRight(normalized);
                  commitCompare({ right: normalized });
                }}
              />
              {compareRightCheck.ok ? null : <span className="lm-field__error">{compareRightCheck.error}</span>}
            </label>
          </>
        ) : isMath ? (
          <>
            <label className="lm-field">
              <span className="lm-field__label">运算符</span>
              <select
                className="lm-field__control"
                value={mathOp}
                disabled={locked}
                onChange={(event) => {
                  const op = event.target.value as MathOperator;
                  setMathOp(op);
                  commitMath({ op });
                }}
              >
                {MATH_OPERATORS.map((op) => (
                  <option key={op} value={op}>
                    {MATH_OPERATOR_LABELS[op]}
                  </option>
                ))}
              </select>
            </label>
            <label className="lm-field">
              <span className="lm-field__label">目标字地址（可写）</span>
              <input
                className={`lm-field__control lm-field__control--mono${mathDstCheck.ok ? '' : ' is-invalid'}`}
                value={mathDst}
                disabled={locked}
                placeholder="MW1"
                onChange={(event) => setMathDst(event.target.value)}
                onBlur={() => {
                  if (!mathDstCheck.ok) return;
                  const normalized = mathDstCheck.parsed?.normalized ?? mathDst;
                  setMathDst(normalized);
                  commitMath({ dst: normalized });
                }}
              />
              {mathDstCheck.ok ? (
                <span className="lm-field__hint">
                  当前值 {formatValue(values[mathDst.toUpperCase()], 'DINT')}
                </span>
              ) : (
                <span className="lm-field__error">{mathDstCheck.error}</span>
              )}
            </label>
            <label className="lm-field">
              <span className="lm-field__label">操作数 a</span>
              <input
                className={`lm-field__control lm-field__control--mono${mathACheck.ok ? '' : ' is-invalid'}`}
                value={mathA}
                disabled={locked}
                placeholder="MW0"
                onChange={(event) => setMathA(event.target.value)}
                onBlur={() => {
                  if (!mathACheck.ok) return;
                  const normalized = mathACheck.parsed?.normalized ?? mathA;
                  setMathA(normalized);
                  commitMath({ a: normalized });
                }}
              />
              {mathACheck.ok ? null : <span className="lm-field__error">{mathACheck.error}</span>}
            </label>
            {isUnaryMathOperator(mathOp) ? null : (
              <label className="lm-field">
                <span className="lm-field__label">操作数 b</span>
                <input
                  className={`lm-field__control lm-field__control--mono${mathBCheck.ok ? '' : ' is-invalid'}`}
                  value={mathB}
                  disabled={locked}
                  placeholder="1"
                  onChange={(event) => setMathB(event.target.value)}
                  onBlur={() => {
                    if (!mathBCheck.ok) return;
                    const normalized = mathBCheck.parsed?.normalized ?? mathB;
                    setMathB(normalized);
                    commitMath({ b: normalized });
                  }}
                />
                {mathBCheck.ok ? null : <span className="lm-field__error">{mathBCheck.error}</span>}
              </label>
            )}
          </>
        ) : isCall ? (
          <>
            <label className="lm-field">
              <span className="lm-field__label">实例（{pou.name} 的局部变量）</span>
              <input
                className={`lm-field__control lm-field__control--mono${
                  callSpec.instance && localNameSet.has(callSpec.instance.toUpperCase()) ? '' : ' is-invalid'
                }`}
                value={callSpec.instance}
                disabled={locked}
                list="lm-call-instances"
                placeholder="MyTimer"
                data-field="call-instance"
                onChange={(event) => commitCall({ instance: event.target.value })}
                onBlur={() => {
                  const found = declaredSymbol
                    ? undefined
                    : localVariables.find((variable) => variable.name.toUpperCase() === callSpec.instance.trim().toUpperCase());
                  if (found) commitCall({ instance: found.name });
                }}
              />
              <datalist id="lm-call-instances">
                {instanceOptions.map((variable) => (
                  <option key={variable.id} value={variable.name}>
                    {variable.name} : {variable.type}
                  </option>
                ))}
              </datalist>
              {callSpec.instance && localNameSet.has(callSpec.instance.toUpperCase()) ? (
                <span className="lm-field__hint">
                  实例路径 {pou.name}.{callSpec.instance} · 状态保存在实例区，跨扫描保持
                </span>
              ) : (
                <span className="lm-field__error">
                  需先在「局部变量」页签声明「{callSpec.instance || '实例名'} : {callSpec.fbType}」，否则编译报 E6009
                </span>
              )}
            </label>
            <label className="lm-field">
              <span className="lm-field__label">功能块类型</span>
              <select
                className="lm-field__control"
                value={callSpec.fbType}
                disabled={locked}
                data-field="call-fbtype"
                onChange={(event) => changeFbType(event.target.value)}
              >
                {fbTypeOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <span className="lm-field__hint">内建 FB 与自定义 FB 使用同一套实例化 / 调用语义</span>
            </label>
            {callPins.map((pin) => {
              const value = (pin.direction === 'IN' ? callSpec.inputs[pin.name] : callSpec.outputs[pin.name]) ?? '';
              return (
                <label className="lm-field" key={`${pin.direction}-${pin.name}`} data-field={`call-pin-${pin.name}`}>
                  <span className="lm-field__label">
                    {pin.name}（{pin.direction === 'IN' ? '输入' : '输出'} · {pin.type}）
                  </span>
                  <input
                    className="lm-field__control lm-field__control--mono"
                    value={value}
                    disabled={locked}
                    placeholder={pin.type === 'BOOL' ? '留空 = 母线' : pin.type === 'TIME' ? '1000' : 'MW0'}
                    onChange={(event) => commitCallPin(pin, event.target.value)}
                  />
                </label>
              );
            })}
          </>
        ) : (
          <label className="lm-field">
            <span className="lm-field__label">地址</span>
            <input
              className={`lm-field__control lm-field__control--mono${check.ok ? '' : ' is-invalid'}`}
              value={address}
              disabled={locked}
              inputMode="text"
              autoCapitalize="characters"
              placeholder={placeholder}
              aria-invalid={!check.ok}
              onChange={(event) => setAddress(event.target.value)}
              onBlur={commitAddress}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitAddress();
                }
              }}
            />
            {check.ok ? (
              <span className="lm-field__hint">
                当前值{' '}
                {isCounter
                  ? `CV ${counterRuntime?.current ?? 0} / PV ${counterRuntime?.preset ?? 0}${
                      counterRuntime?.done ? ' · Q=1' : ' · Q=0'
                    }`
                  : isPid
                    ? `SP ${pidRuntime?.sp ?? 0} · PV ${pidRuntime?.pv ?? 0} · MV ${pidRuntime?.mv ?? 0} · ${
                        pidRuntime?.mode === 'manual' ? '手动' : '自动'
                      }`
                    : formatValue(values[element.address], isTimer ? 'TIMER' : 'BOOL')}
                {check.normalized !== element.address ? ` · 将保存为 ${check.normalized}` : ''}
              </span>
            ) : (
              <span className="lm-field__error">{check.error}</span>
            )}
          </label>
        )}

        {isTimer ? (
          <label className="lm-field lm-field--wide">
            <span className="lm-field__label">
              预设时间 PT（ms）· {element.kind === 'TOF' ? '断电后延时' : element.kind === 'TP' ? '脉冲宽度' : '接通延时'}
            </span>
            <div className="lm-field__row">
              <input
                className="lm-field__control lm-field__control--mono"
                type="number"
                min={LIMITS.minPresetMs}
                max={LIMITS.maxPresetMs}
                step={100}
                value={preset}
                disabled={locked}
                onChange={(event) => setPreset(event.target.value)}
                onBlur={() => commitPreset(preset)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitPreset(preset);
                  }
                }}
              />
              <span className="lm-field__hint">{formatDuration(Number(preset) || 0)}</span>
            </div>
            <div className="lm-field__chips">
              {PRESET_SHORTCUTS.map((ms) => (
                <button
                  key={ms}
                  type="button"
                  className="lm-chip lm-chip--tiny"
                  disabled={locked}
                  onClick={() => commitPreset(String(ms))}
                >
                  {formatDuration(ms)}
                </button>
              ))}
            </div>
          </label>
        ) : null}

        {element.kind === 'TONR' ? (
          <label className="lm-field">
            <span className="lm-field__label">复位输入 RESET（建议填写）</span>
            <input
              className={`lm-field__control lm-field__control--mono${
                validateElementAddress('NO', element.resetInput ?? '', convention).ok ? '' : ' is-invalid'
              }`}
              value={element.resetInput ?? ''}
              disabled={locked}
              placeholder={convention === 'iec' ? 'M0.1' : 'M1'}
              onChange={(event) => dispatchUpdate({ resetInput: event.target.value })}
              onBlur={() => {
                const raw = (element.resetInput ?? '').trim();
                if (!raw) return;
                const check = validateElementAddress('NO', raw, convention);
                if (check.ok) dispatchUpdate({ resetInput: check.normalized });
              }}
            />
            {validateElementAddress('NO', element.resetInput ?? '', convention).ok ? (
              <span className="lm-field__hint">RESET=1 时累计时间清零、Q 复位；留空会有编译警告 W3014</span>
            ) : (
              <span className="lm-field__error">
                {validateElementAddress('NO', element.resetInput ?? '', convention).error ??
                  '复位输入必须是 I/Q/M 位地址'}
              </span>
            )}
          </label>
        ) : null}

        {isCounter ? (
          <>
            <label className="lm-field">
              <span className="lm-field__label">预设值（PV，常数或字地址）</span>
              <input
                className={`lm-field__control lm-field__control--mono${presetCheck.ok ? '' : ' is-invalid'}`}
                value={counterPreset}
                disabled={locked}
                placeholder="10 或 MW2"
                data-field="counter-preset"
                onChange={(event) => setCounterPreset(event.target.value)}
                onBlur={commitCounterPreset}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitCounterPreset();
                  }
                }}
              />
              {presetCheck.ok ? (
                <span className="lm-field__hint">
                  {element.kind === 'CTUD'
                    ? 'CTUD 的 PV 只支持常数（v1）'
                    : '达到 PV 时完成位 Q=1；计数饱和在 PV'}
                </span>
              ) : (
                <span className="lm-field__error">{presetCheck.error}</span>
              )}
            </label>
            <label className="lm-field">
              <span className="lm-field__label">复位输入（可空）</span>
              <input
                className={`lm-field__control lm-field__control--mono${resetCheck.ok ? '' : ' is-invalid'}`}
                value={counterReset}
                disabled={locked}
                placeholder={convention === 'iec' ? 'M0.1' : 'M1'}
                data-field="counter-reset"
                onChange={(event) => setCounterReset(event.target.value)}
                onBlur={commitCounterReset}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitCounterReset();
                  }
                }}
              />
              {resetCheck.ok ? (
                <span className="lm-field__hint">
                  复位为 1 时 CV 归零、Q 复位；留空表示不做程序复位（规则会提示）
                </span>
              ) : (
                <span className="lm-field__error">
                  {resetCheck.error ?? '复位输入必须是 I/Q/M 位地址'}
                </span>
              )}
            </label>
            <div className="lm-field lm-field--wide">
              <span className="lm-field__label">运行时</span>
              <span className="lm-field__hint" data-field="counter-runtime">
                CV {counterRuntime?.current ?? 0} / PV {counterRuntime?.preset ?? 0} · Q{' '}
                {counterRuntime?.done ? '1' : '0'} · 触点可读 C0.Q（完成位）与 C0.CV（当前值）
              </span>
            </div>
          </>
        ) : null}

        {isPid ? (
          <>
            {pidNumberFields.map((field) => {
              const error = pidNumberError(field.key, field.min, field.max);
              return (
                <label className="lm-field" key={field.key} data-field={`pid-${field.key}`}>
                  <span className="lm-field__label">{field.label}</span>
                  <input
                    className={`lm-field__control lm-field__control--mono${error ? ' is-invalid' : ''}`}
                    type="number"
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={pidField(field.key)}
                    disabled={locked}
                    onChange={(event) => setPidField(field.key, event.target.value)}
                    onBlur={() => commitPidNumber(field.key, field.min, field.max)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        commitPidNumber(field.key, field.min, field.max);
                      }
                    }}
                  />
                  {error ? <span className="lm-field__error">{error}</span> : <span className="lm-field__hint">{field.hint}</span>}
                </label>
              );
            })}
            <label className="lm-field" data-field="pid-pv">
              <span className="lm-field__label">过程值 PV（字地址）</span>
              <input
                className={`lm-field__control lm-field__control--mono${pidOperandChecks.pv.ok ? '' : ' is-invalid'}`}
                value={pidField('pv')}
                disabled={locked}
                placeholder="IW0"
                onChange={(event) => setPidField('pv', event.target.value)}
                onBlur={() => commitPidOperand('pv')}
              />
              {pidOperandChecks.pv.ok ? (
                <span className="lm-field__hint">
                  实际值 {formatValue(values[(pidOperandChecks.pv.parsed?.normalized ?? 'IW0').toUpperCase()], 'DINT')}
                </span>
              ) : (
                <span className="lm-field__error">{pidOperandChecks.pv.error}</span>
              )}
            </label>
            <label className="lm-field" data-field="pid-sp">
              <span className="lm-field__label">设定值 SP（字地址或常数）</span>
              <input
                className={`lm-field__control lm-field__control--mono${pidOperandChecks.sp.ok ? '' : ' is-invalid'}`}
                value={pidField('sp')}
                disabled={locked}
                placeholder="MW1"
                onChange={(event) => setPidField('sp', event.target.value)}
                onBlur={() => commitPidOperand('sp')}
              />
              {pidOperandChecks.sp.ok ? null : <span className="lm-field__error">{pidOperandChecks.sp.error}</span>}
            </label>
            <label className="lm-field" data-field="pid-mv">
              <span className="lm-field__label">输出 MV（QW / MW）</span>
              <input
                className={`lm-field__control lm-field__control--mono${pidOperandChecks.mv.ok ? '' : ' is-invalid'}`}
                value={pidField('mv')}
                disabled={locked}
                placeholder="QW0"
                onChange={(event) => setPidField('mv', event.target.value)}
                onBlur={() => commitPidOperand('mv')}
              />
              {pidOperandChecks.mv.ok ? (
                <span className="lm-field__hint">
                  当前输出 {pidRuntime?.mv ?? formatValue(values[(pidOperandChecks.mv.parsed?.normalized ?? 'QW0').toUpperCase()], 'DINT')}
                </span>
              ) : (
                <span className="lm-field__error">{pidOperandChecks.mv.error}</span>
              )}
            </label>
            <label className="lm-field" data-field="pid-auto">
              <span className="lm-field__label">自动 / 手动切换位（可空）</span>
              <input
                className={`lm-field__control lm-field__control--mono${pidOperandChecks.auto.ok ? '' : ' is-invalid'}`}
                value={pidField('autoInput')}
                disabled={locked}
                placeholder={convention === 'iec' ? 'M2.0' : 'M2'}
                onChange={(event) => setPidField('autoInput', event.target.value)}
                onBlur={() => commitPidOperand('autoInput')}
              />
              {pidOperandChecks.auto.ok ? (
                <span className="lm-field__hint">位为 1 = 自动 PID；为 0 = 手动输出下方设定值；留空始终自动</span>
              ) : (
                <span className="lm-field__error">{pidOperandChecks.auto.error}</span>
              )}
            </label>
            <label className="lm-field" data-field="pid-manual">
              <span className="lm-field__label">手动输出值（常数或字地址）</span>
              <input
                className={`lm-field__control lm-field__control--mono${pidOperandChecks.manual.ok ? '' : ' is-invalid'}`}
                value={pidField('manual')}
                disabled={locked}
                placeholder="20"
                onChange={(event) => setPidField('manual', event.target.value)}
                onBlur={() => commitPidOperand('manual')}
              />
              {pidOperandChecks.manual.ok ? null : (
                <span className="lm-field__error">{pidOperandChecks.manual.error}</span>
              )}
            </label>
            <div className="lm-field lm-field--wide">
              <span className="lm-field__label">PID 运行时</span>
              <span className="lm-field__hint" data-field="pid-runtime">
                {pidRuntime
                  ? `${pidRuntime.mode === 'manual' ? '手动' : '自动'} · SP ${pidRuntime.sp} · PV ${pidRuntime.pv} · 误差 ${pidRuntime.error} · MV ${pidRuntime.mv}${
                      pidRuntime.saturated ? '（限幅中）' : ''
                    } · 积分 ${pidRuntime.i.toFixed(2)}`
                  : '启动仿真后显示 SP / PV / MV 与积分项；抗积分饱和采用条件积分法'}
              </span>
            </div>
          </>
        ) : null}

        <label className="lm-field lm-field--wide">
          <span className="lm-field__label">元件说明</span>
          <input
            className="lm-field__control"
            value={element.comment ?? ''}
            placeholder="可选，例如：正转自锁"
            onChange={(event) => dispatchUpdate({ comment: event.target.value })}
          />
        </label>
      </div>

      <footer className="lm-inspector__foot">
        <button
          type="button"
          className="lm-chip"
          disabled={locked || elementIndex <= 0}
          onClick={() =>
            projectStore.dispatch({
              type: 'element/move',
              rungId: rung.id,
              elementId: element.id,
              direction: -1,
            })
          }
        >
          ← 左移
        </button>
        <button
          type="button"
          className="lm-chip"
          disabled={locked || elementIndex >= rung.elements.length - 1}
          onClick={() =>
            projectStore.dispatch({
              type: 'element/move',
              rungId: rung.id,
              elementId: element.id,
              direction: 1,
            })
          }
        >
          右移 →
        </button>
        <button
          type="button"
          className={`lm-chip${element.parallelGroup ? ' is-on' : ''}`}
          disabled={!canParallel}
          title={
            canParallel
              ? '与前一个元件组成并联支路（OR）'
              : isContact
                ? '前一个元件必须是触点才能并联'
                : '只有触点（含比较触点）可以并联'
          }
          onClick={() =>
            projectStore.dispatch({
              type: 'element/toggleParallel',
              rungId: rung.id,
              elementId: element.id,
            })
          }
        >
          {element.parallelGroup ? '取消并联' : '与上一元件并联'}
        </button>
        <button
          type="button"
          className="lm-chip"
          disabled={!canJoinBranch}
          title={
            canJoinBranch
              ? '并入上一元件所在的并联支路，与它串联（AND）'
              : '上一元件需要在并联组里才能并入同一支路'
          }
          onClick={() => joinElementBranch(rung.id, element.id)}
        >
          并入支路（串联）
        </button>
        <button
          type="button"
          className="lm-chip lm-chip--danger"
          disabled={locked}
          onClick={() => {
            projectStore.dispatch({ type: 'element/delete', rungId: rung.id, elementId: element.id });
            onClose();
          }}
        >
          删除元件
        </button>
      </footer>
      <p className="lm-inspector__hint">
        支持多组并联与「并联中再串联」（如 (A·B) ∥ C）；嵌套并联暂不支持：一个元件只能属于一条并联支路，
        需要 (A+B)·C 时请把 A/B 放在同一并联组，C 串联在组后。
      </p>
    </section>
  );
}

export default ElementInspector;
