import { useMemo, useState } from 'react';
import type { FaultCategory, RootCauseHypothesis } from '../../types/faults';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { blindBoxStore, submitRootCause } from '../../store/blindBoxStore';
import { useAddressConvention, useFormatAddress } from '../../hooks/useAddressDisplay';
import { normalizeAddress } from '../../utils/address';

const CATEGORY_OPTIONS: Array<{ value: FaultCategory | 'unknown'; label: string }> = [
  { value: 'sensor-jitter', label: '传感器信号抖动' },
  { value: 'timer-reset', label: '定时器被意外复位' },
  { value: 'interlock-short', label: '互锁触点被短接' },
  { value: 'coil-tamper', label: '线圈地址被篡改' },
  { value: 'unknown', label: '不确定' },
];

const FIX_OPTIONS: Array<{ value: NonNullable<RootCauseHypothesis['fixClaim']>; label: string }> = [
  { value: 'filter-input', label: '输入侧加滤波/更换信号源' },
  { value: 'reset-timer-input', label: '收敛定时器的使能/复位条件' },
  { value: 'remove-bypass', label: '恢复被旁路的互锁触点' },
  { value: 'restore-address', label: '把线圈地址改回原地址' },
  { value: 'other', label: '其他' },
];

/**
 * 根因提交表单。字段全部结构化，避免纯自然语言关键词撞运气（F-05）。
 * 判定结果只显示「缺失维度」，不显示标准答案原文。
 */
export function RootCauseForm() {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const session = useStoreSelector(blindBoxStore, (state) => state.session);
  const notice = useStoreSelector(blindBoxStore, (state) => state.notice);
  const [category, setCategory] = useState<FaultCategory | 'unknown'>('unknown');
  const [address, setAddress] = useState('');
  const [rungId, setRungId] = useState('');
  const [narrative, setNarrative] = useState('');
  const [fixClaim, setFixClaim] = useState<RootCauseHypothesis['fixClaim']>('other');
  const [verdict, setVerdict] = useState<'correct' | 'partial' | 'wrong' | null>(null);
  const convention = useAddressConvention();
  const format = useFormatAddress();

  const addresses = useMemo(() => project.variables.map((variable) => variable.address), [project]);
  const addressSet = useMemo(() => new Set(addresses.map((item) => item.toUpperCase())), [addresses]);
  // 输入既可写 I0.0（IEC）也可写 X0（legacy），统一归一化后再查变量表
  const normalize = (raw: string): string => {
    const check = normalizeAddress(raw, convention);
    return check.ok ? check.normalized : raw.trim().toUpperCase();
  };
  const addressValid = addressSet.has(normalize(address));

  if (!session) return null;

  const submit = () => {
    const result = submitRootCause({
      category,
      address: normalize(address),
      rungId: rungId || null,
      narrative,
      fixClaim,
    });
    setVerdict(result);
  };

  const disabled = !addressValid || narrative.trim().length < 8 || category === 'unknown';

  return (
    <form
      className="lm-rootcause"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) submit();
      }}
    >
      <h4 className="lm-rootcause__title">提交根因假设</h4>

      <div className="lm-rootcause__field">
        <span className="lm-rootcause__label">故障类别</span>
        <div className="lm-rootcause__pills" role="radiogroup" aria-label="故障类别">
          {CATEGORY_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={category === option.value}
              className={`lm-rootcause__pill${category === option.value ? ' is-active' : ''}`}
              onClick={() => setCategory(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <label className="lm-rootcause__field">
        <span className="lm-rootcause__label">目标地址</span>
        <input
          className="lm-rootcause__input"
          list="lm-rootcause-addresses"
          value={address}
          placeholder={`例如 ${format('T0')} / ${format('Y1')}（I0.0 与 X0 均可）`}
          onChange={(event) => setAddress(event.target.value.toUpperCase())}
          onBlur={() => {
            // 归一化后按当前显示约定回显：I0.0 / X0 都接受，但显示跟随顶栏开关
            if (address && addressValid) setAddress(format(normalize(address)));
          }}
        />
        <datalist id="lm-rootcause-addresses">
          {addresses.map((item) => (
            <option key={item} value={format(item)} />
          ))}
        </datalist>
        {address && !addressValid ? (
          <span className="lm-rootcause__error">
            该地址不在变量表中（I0.0 与 X0 等写法会自动归一化，可直接填 {format('X0')}）
          </span>
        ) : null}
      </label>

      <label className="lm-rootcause__field">
        <span className="lm-rootcause__label">涉及梯级</span>
        <select className="lm-rootcause__input" value={rungId} onChange={(event) => setRungId(event.target.value)}>
          <option value="">（不确定）</option>
          {project.rungs.map((rung, index) => (
            <option key={rung.id} value={rung.id}>
              L{index + 1} · {rung.comment || '未命名梯级'}
            </option>
          ))}
        </select>
      </label>

      <label className="lm-rootcause__field">
        <span className="lm-rootcause__label">触发条件描述（≥ 8 字）</span>
        <textarea
          className="lm-rootcause__textarea"
          value={narrative}
          maxLength={200}
          rows={3}
          placeholder="例如：同时按下两个启动按钮时两个输出一起亮；每 6 个扫描掉一次"
          onChange={(event) => setNarrative(event.target.value)}
        />
      </label>

      <label className="lm-rootcause__field">
        <span className="lm-rootcause__label">主张的修复</span>
        <select
          className="lm-rootcause__input"
          value={fixClaim}
          onChange={(event) => setFixClaim(event.target.value as RootCauseHypothesis['fixClaim'])}
        >
          {FIX_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <button type="submit" className="lm-btn lm-btn--primary lm-btn--sm" disabled={disabled}>
        提交并由引擎判定
      </button>

      {verdict && verdict !== 'correct' ? (
        <div className={`lm-rootcause__verdict lm-rootcause__verdict--${verdict}`} role="status">
          <strong>{verdict === 'partial' ? '部分命中' : '尚未命中'}</strong>
          <span>{notice ?? '教练只提示缺失维度，不公布答案'}</span>
        </div>
      ) : null}
      {verdict === 'correct' ? (
        <div className="lm-rootcause__verdict lm-rootcause__verdict--correct" role="status">
          <strong>定位成功</strong>
          <span>复盘已生成，可在弹窗中查看并导出。</span>
        </div>
      ) : null}
    </form>
  );
}

export default RootCauseForm;
