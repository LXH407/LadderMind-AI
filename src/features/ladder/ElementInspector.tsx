import { useEffect, useState } from 'react';
import type { ElementKind, LadderElement, Rung } from '../../types';
import {
  DEFAULT_ELEMENT_ADDRESS,
  ELEMENT_KIND_LABELS,
  PRESET_SHORTCUTS,
} from '../../constants/addresses';
import { LIMITS } from '../../constants/limits';
import { useAddressConvention, useAddressPlaceholder, useFormatAddress } from '../../hooks/useAddressDisplay';
import { joinElementBranch } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { simStore } from '../../store/simStore';
import { validateElementAddress } from '../../utils/address';
import { formatValue } from '../../utils/format';
import { formatDuration } from '../../utils/time';

const KINDS: ElementKind[] = ['NO', 'NC', 'COIL', 'SET', 'RESET', 'TON', 'INTERLOCK'];

interface ElementInspectorProps {
  rung: Rung;
  element: LadderElement;
  locked: boolean;
  onClose: () => void;
}

/** 元件检查器：地址 / 种类 / TON 预设 / 互锁 / 并联 / 顺序 / 删除 */
export function ElementInspector({ rung, element, locked, onClose }: ElementInspectorProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const values = useStoreSelector(simStore, (state) => state.values);
  const convention = useAddressConvention();
  const format = useFormatAddress();
  const placeholder = useAddressPlaceholder();
  const [address, setAddress] = useState(element.address ? format(element.address) : '');
  const [preset, setPreset] = useState(String(element.presetMs ?? 3000));
  const [interlockTarget, setInterlockTarget] = useState(
    element.interlock?.targetAddress ? format(element.interlock.targetAddress) : '',
  );
  const [interlockNote, setInterlockNote] = useState(element.interlock?.note ?? '互锁标注');

  useEffect(() => {
    setAddress(element.address ? format(element.address) : '');
    setPreset(String(element.presetMs ?? 3000));
    setInterlockTarget(element.interlock?.targetAddress ? format(element.interlock.targetAddress) : '');
    setInterlockNote(element.interlock?.note ?? '互锁标注');
  }, [element.id, element.address, element.presetMs, element.interlock?.targetAddress, element.interlock?.note, format]);

  const check = validateElementAddress(element.kind, address, convention);
  const variable = project.variables.find((item) => item.address === element.address.toUpperCase());
  const elementIndex = rung.elements.findIndex((item) => item.id === element.id);
  const isContact = element.kind === 'NO' || element.kind === 'NC';
  const previous = rung.elements[elementIndex - 1];
  const previousIsContact = previous?.kind === 'NO' || previous?.kind === 'NC';
  const canParallel = elementIndex > 0 && isContact && previousIsContact && !locked;
  const canJoinBranch = canParallel && Boolean(previous?.parallelGroup);

  const dispatchUpdate = (patch: Partial<LadderElement>) =>
    projectStore.dispatch({ type: 'element/update', rungId: rung.id, elementId: element.id, patch });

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

  const isInterlock = element.kind === 'INTERLOCK';
  const interlockCheck = validateElementAddress('NO', interlockTarget, convention);

  return (
    <section className="lm-inspector" aria-label="元件属性">
      <header className="lm-inspector__head">
        <span className="lm-inspector__title">
          {ELEMENT_KIND_LABELS[element.kind]}{' '}
          {isInterlock
            ? `互锁 ${element.interlock?.targetAddress ? format(element.interlock.targetAddress) : ''}`
            : format(element.address)}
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
                presetMs: kind === 'TON' ? element.presetMs ?? 3000 : element.presetMs,
                interlock:
                  kind === 'INTERLOCK'
                    ? element.interlock ?? { targetAddress: 'Y1', note: '互锁标注' }
                    : element.interlock,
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
                当前值 {formatValue(values[element.address], element.kind === 'TON' ? 'TIMER' : 'BOOL')}
                {check.normalized !== element.address ? ` · 将保存为 ${check.normalized}` : ''}
              </span>
            ) : (
              <span className="lm-field__error">{check.error}</span>
            )}
          </label>
        )}

        {element.kind === 'TON' ? (
          <label className="lm-field lm-field--wide">
            <span className="lm-field__label">预设时间（ms）</span>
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
                : '只有常开 / 常闭触点可以并联'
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
