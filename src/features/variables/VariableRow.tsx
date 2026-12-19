import { useEffect, useRef, useState } from 'react';
import type { VariableRowData } from '../../types';
import { ORIGIN_LABELS, REMOTE_STATE_LABELS } from '../../constants/addresses';
import { LIMITS } from '../../constants/limits';
import { useFormatAddress } from '../../hooks/useAddressDisplay';
import { setForce, toggleInput } from '../../store/actions';
import { projectStore } from '../../store/projectStore';
import { formatValue } from '../../utils/format';

interface VariableRowProps {
  row: VariableRowData;
  highlight?: boolean;
  /** 数组行：可展开元素 */
  expandable?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
}

export function VariableRow({ row, highlight = false, expandable = false, expanded = false, onToggle }: VariableRowProps) {
  const { variable, value, origin, forced, monitored, remoteState, forceable } = row;
  const format = useFormatAddress();
  const displayAddress = format(variable.address);
  const [flash, setFlash] = useState(false);
  const previousKey = useRef<number | null>(null);

  // 只对「BOOL 值变化 / 定时器完成位变化」闪烁，TIMER 的毫秒递增不触发
  const flashKey =
    variable.type === 'BOOL'
      ? Number(Boolean(value))
      : variable.type === 'TIMER'
        ? Number(Number(value) >= (variable.presetMs ?? Number.POSITIVE_INFINITY))
        : Number(value);

  useEffect(() => {
    if (previousKey.current === null) {
      previousKey.current = flashKey;
      return;
    }
    if (previousKey.current === flashKey) return;
    previousKey.current = flashKey;
    setFlash(true);
    const timer = window.setTimeout(() => setFlash(false), LIMITS.flashMs);
    return () => window.clearTimeout(timer);
  }, [flashKey]);

  const isTrue = variable.type === 'BOOL' ? Boolean(value) : Number(value) !== 0;

  return (
    <tr
      className={`lm-var-row${flash ? ' is-flash' : ''}${forced ? ' is-forced' : ''}${highlight ? ' is-focus' : ''}`}
      data-address={variable.address}
    >
      <td>
        {expandable ? (
          <button
            type="button"
            className="lm-var-row__expand"
            aria-expanded={expanded}
            title={expanded ? '收起数组元素' : `展开 ${variable.array ? variable.array.upper - variable.array.lower + 1 : 0} 个数组元素`}
            onClick={onToggle}
          >
            {expanded ? '▾' : '▸'}
          </button>
        ) : null}
        <span className={`lm-addr lm-addr--${variable.area.toLowerCase()}`} data-address={variable.address}>
          {displayAddress}
        </span>
        {variable.array ? (
          <span className="lm-var-row__array">
            [{variable.array.lower}..{variable.array.upper}]
          </span>
        ) : null}
      </td>
      <td className="lm-var-row__name" title={variable.comment ?? variable.name}>
        {variable.name}
      </td>
      <td className="lm-var-row__type">{variable.type}</td>
      <td>
        {variable.area === 'X' && variable.type === 'BOOL' && !forced ? (
          <button
            type="button"
            className={`lm-value lm-value--toggle${isTrue ? ' is-true' : ''}`}
            aria-pressed={isTrue}
            title={`切换 ${displayAddress}（写入输入映像；也可直接输入 X0 / I0.0）`}
            onClick={() => toggleInput(variable.address, 'local')}
          >
            {formatValue(value, variable.type)}
          </button>
        ) : (
          <span className={`lm-value${isTrue ? ' is-true' : ''}${forced ? ' is-forced' : ''}`}>
            {formatValue(value, variable.type)}
            {variable.type === 'TIMER' ? <span className="lm-value__unit">ms</span> : null}
          </span>
        )}
      </td>
      <td>
        <span className={`lm-origin${origin === 'mobile-remote' ? ' is-remote' : ''}${origin === 'forced' ? ' is-forced' : ''}`}>
          {ORIGIN_LABELS[origin]}
        </span>
      </td>
      <td>
        <div className="lm-flags">
          {forceable ? (
            <>
              <button
                type="button"
                className={`lm-flag lm-flag--force${forced ? ' is-on' : ''}`}
                title={forced ? `解除 ${displayAddress} 强制` : `强制 ${displayAddress} 为 1（仅输入 / M 可强制）`}
                onClick={() => setForce(variable.address, forced ? null : true)}
              >
                {forced ? '解除' : '强制'}
              </button>
              {forced ? (
                <button
                  type="button"
                  className="lm-flag lm-flag--toggle is-on"
                  title={`${displayAddress} 强制值取反`}
                  onClick={() => setForce(variable.address, !value)}
                >
                  取反
                </button>
              ) : null}
            </>
          ) : (
            <button type="button" className="lm-flag" disabled title="输出 / 定时器不可强制">
              不可强制
            </button>
          )}
          <button
            type="button"
            className={`lm-flag lm-flag--toggle${monitored ? ' is-on' : ''}`}
            aria-pressed={monitored}
            title="切换监控状态"
            onClick={() =>
              projectStore.dispatch({ type: 'variable/toggleMonitor', variableId: variable.id })
            }
          >
            {monitored ? '监控中' : '未监控'}
          </button>
        </div>
      </td>
      <td>
        <span className={`lm-remote-state lm-remote-state--${remoteState}`}>
          {REMOTE_STATE_LABELS[remoteState]}
        </span>
      </td>
    </tr>
  );
}

export default VariableRow;
