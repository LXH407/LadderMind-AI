/**
 * 设置页 · PLC 适配器分区（阶段 5）。
 *
 * 覆盖：三种模式切换（模拟 PLC / 真实 PLC 网关 / Web Serial）、
 * 两张配置表单（带校验与禁用态）、连接测试、当前状态与最近错误、回退提示。
 */
import { useEffect, useMemo, useState } from 'react';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import { IconReset } from '../../components/icons';
import {
  DEFAULT_GATEWAY_CONFIG,
  listAdapters,
  normalizeGatewayConfig,
  validateGatewayConfig,
  type GatewayConfig,
  type GatewayConfigErrors,
  type GatewayField,
} from '../../adapters';
import type { AdapterId, PLCConnectionState } from '../../types';
import {
  adapterStore,
  DEFAULT_SERIAL_CONFIG,
  requestAdapterMode,
  retryAdapter,
  testActiveConnection,
  updateGatewayConfig,
  updateSerialConfig,
  type SerialConfig,
} from '../../store/adapterStore';
import { useStoreSelector } from '../../store/hooks';

const STATUS_LABELS: Record<PLCConnectionState, string> = {
  disconnected: '未连接',
  connecting: '连接中',
  connected: '已连接',
  fallback: '已回退（模拟 PLC 生效）',
  error: '连接异常',
};

const STATUS_TONE: Record<PLCConnectionState, 'neutral' | 'warning' | 'success' | 'danger'> = {
  disconnected: 'neutral',
  connecting: 'warning',
  connected: 'success',
  fallback: 'warning',
  error: 'danger',
};

const MODE_HINT: Record<AdapterId, string> = {
  mock: '默认模式，完全离线。X 输入来自本地灯板与强制表，逻辑在浏览器内扫描。',
  'modbus-gateway': 'I/O 走本机/局域网的 Modbus→HTTP/WS 网关；逻辑仍在本地扫描（半实物仿真）。',
  webserial: '实验性：仅验证串口可达，不解析 PLC 协议，输入恒为 0。',
};

/** 连接测试失败分类的中文标签：用来区分「网关无响应」与「协议错误」 */
const TEST_KIND_LABELS: Record<string, string> = {
  unreachable: '网关无响应',
  timeout: '请求超时',
  http: 'HTTP 错误',
  protocol: '协议错误',
  config: '配置不合法',
};

/* ---------------------------- 表单草稿 ---------------------------- */

interface GatewayDraft {
  gatewayUrl: string;
  protocol: 'http' | 'ws';
  wsPath: string;
  unitId: string;
  pollIntervalMs: string;
  timeoutMs: string;
  xBase: string;
  yBase: string;
  token: string;
  readOutputs: boolean;
}

function toDraft(config: GatewayConfig): GatewayDraft {
  return {
    gatewayUrl: config.gatewayUrl,
    protocol: config.protocol,
    wsPath: config.wsPath,
    unitId: String(config.unitId),
    pollIntervalMs: String(config.pollIntervalMs),
    timeoutMs: String(config.timeoutMs),
    xBase: String(config.xBase),
    yBase: String(config.yBase),
    token: config.token,
    readOutputs: config.readOutputs,
  };
}

const NUMERIC_FIELDS: Array<{ field: GatewayField; key: keyof GatewayDraft }> = [
  { field: 'unitId', key: 'unitId' },
  { field: 'pollIntervalMs', key: 'pollIntervalMs' },
  { field: 'timeoutMs', key: 'timeoutMs' },
  { field: 'xBase', key: 'xBase' },
  { field: 'yBase', key: 'yBase' },
];

function parseDraft(draft: GatewayDraft): { config: GatewayConfig; errors: GatewayConfigErrors } {
  const errors: GatewayConfigErrors = {};
  const numbers: Record<string, number> = {};
  NUMERIC_FIELDS.forEach(({ field, key }) => {
    const raw = String(draft[key]).trim();
    const value = Number(raw);
    if (!raw || !Number.isFinite(value)) {
      errors[field] = '请输入数字';
      numbers[field] = Number.NaN;
      return;
    }
    numbers[field] = value;
  });

  const config: GatewayConfig = {
    gatewayUrl: draft.gatewayUrl.trim(),
    protocol: draft.protocol,
    wsPath: draft.wsPath.trim(),
    unitId: numbers.unitId,
    pollIntervalMs: numbers.pollIntervalMs,
    timeoutMs: numbers.timeoutMs,
    xBase: numbers.xBase,
    yBase: numbers.yBase,
    token: draft.token,
    readOutputs: draft.readOutputs,
  };

  return { config, errors: { ...validateGatewayConfig(config), ...errors } };
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <span className="lm-field__error" role="alert">
      {message}
    </span>
  );
}

/* ---------------------------- 网关表单 ---------------------------- */

function GatewayForm({ disabled }: { disabled: boolean }) {
  const gateway = useStoreSelector(adapterStore, (state) => state.gateway);
  const [draft, setDraft] = useState<GatewayDraft>(() => toDraft(gateway));
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setDraft(toDraft(gateway));
  }, [gateway]);

  const { config, errors } = useMemo(() => parseDraft(draft), [draft]);
  const invalid = Object.keys(errors).length > 0;
  const dirty = useMemo(() => JSON.stringify(toDraft(gateway)) !== JSON.stringify(draft), [gateway, draft]);

  const patch = (next: Partial<GatewayDraft>) => {
    setSaved(false);
    setDraft((prev) => ({ ...prev, ...next }));
  };

  /** 端口单独成框（从 gatewayUrl 派生，避免出现「地址一份、端口另一份」的两套真相） */
  const currentPort = useMemo(() => {
    try {
      return new URL(draft.gatewayUrl).port;
    } catch {
      return '';
    }
  }, [draft.gatewayUrl]);

  const patchPort = (raw: string) => {
    const value = raw.replace(/[^\d]/g, '').slice(0, 5);
    try {
      const url = new URL(draft.gatewayUrl);
      url.port = value;
      patch({ gatewayUrl: url.toString().replace(/\/+$/, '') });
    } catch {
      patch({ gatewayUrl: value ? `http://127.0.0.1:${value}` : draft.gatewayUrl });
    }
  };

  const handleSave = () => {
    if (invalid) return;
    updateGatewayConfig(normalizeGatewayConfig(config));
    setSaved(true);
  };

  const handleReset = () => {
    setSaved(false);
    setDraft(toDraft(DEFAULT_GATEWAY_CONFIG));
  };

  return (
    <div className="lm-settings__form" aria-disabled={disabled}>
      <div className="lm-form-grid">
        <label className="lm-field lm-field--wide">
          <span className="lm-field__label">网关地址</span>
          <input
            className="lm-field__input"
            type="text"
            inputMode="url"
            value={draft.gatewayUrl}
            disabled={disabled}
            placeholder="http://127.0.0.1:8080"
            onChange={(event) => patch({ gatewayUrl: event.target.value })}
            aria-invalid={Boolean(errors.gatewayUrl)}
          />
          <FieldError message={errors.gatewayUrl} />
        </label>

        <label className="lm-field">
          <span className="lm-field__label">端口</span>
          <input
            className="lm-field__input"
            type="number"
            inputMode="numeric"
            min={1}
            max={65535}
            value={currentPort}
            disabled={disabled}
            placeholder="8080"
            onChange={(event) => patchPort(event.target.value)}
            aria-label="网关端口"
          />
        </label>

        <label className="lm-field">
          <span className="lm-field__label">传输方式</span>
          <select
            className="lm-field__input"
            value={draft.protocol}
            disabled={disabled}
            onChange={(event) => patch({ protocol: event.target.value === 'ws' ? 'ws' : 'http' })}
          >
            <option value="http">HTTP 轮询</option>
            <option value="ws">WebSocket 推送</option>
          </select>
        </label>

        <label className="lm-field">
          <span className="lm-field__label">WS 路径（仅 ws 模式）</span>
          <input
            className="lm-field__input"
            type="text"
            value={draft.wsPath}
            disabled={disabled || draft.protocol !== 'ws'}
            onChange={(event) => patch({ wsPath: event.target.value })}
            aria-invalid={Boolean(errors.wsPath)}
          />
          <FieldError message={errors.wsPath} />
        </label>

        <label className="lm-field">
          <span className="lm-field__label">站号（1~247）</span>
          <input
            className="lm-field__input"
            type="number"
            inputMode="numeric"
            min={1}
            max={247}
            value={draft.unitId}
            disabled={disabled}
            onChange={(event) => patch({ unitId: event.target.value })}
            aria-invalid={Boolean(errors.unitId)}
          />
          <FieldError message={errors.unitId} />
        </label>

        <label className="lm-field">
          <span className="lm-field__label">轮询周期（50~1000ms）</span>
          <input
            className="lm-field__input"
            type="number"
            inputMode="numeric"
            min={50}
            max={1000}
            step={10}
            value={draft.pollIntervalMs}
            disabled={disabled || draft.protocol !== 'http'}
            onChange={(event) => patch({ pollIntervalMs: event.target.value })}
            aria-invalid={Boolean(errors.pollIntervalMs)}
          />
          <FieldError message={errors.pollIntervalMs} />
        </label>

        <label className="lm-field">
          <span className="lm-field__label">请求超时（100~5000ms）</span>
          <input
            className="lm-field__input"
            type="number"
            inputMode="numeric"
            min={100}
            max={5000}
            step={100}
            value={draft.timeoutMs}
            disabled={disabled}
            onChange={(event) => patch({ timeoutMs: event.target.value })}
            aria-invalid={Boolean(errors.timeoutMs)}
          />
          <FieldError message={errors.timeoutMs} />
        </label>

        <label className="lm-field">
          <span className="lm-field__label">X 起始线圈</span>
          <input
            className="lm-field__input"
            type="number"
            inputMode="numeric"
            min={0}
            max={65535}
            value={draft.xBase}
            disabled={disabled}
            onChange={(event) => patch({ xBase: event.target.value })}
            aria-invalid={Boolean(errors.xBase)}
          />
          <FieldError message={errors.xBase} />
        </label>

        <label className="lm-field">
          <span className="lm-field__label">Y 起始线圈</span>
          <input
            className="lm-field__input"
            type="number"
            inputMode="numeric"
            min={0}
            max={65535}
            value={draft.yBase}
            disabled={disabled}
            onChange={(event) => patch({ yBase: event.target.value })}
            aria-invalid={Boolean(errors.yBase)}
          />
          <FieldError message={errors.yBase} />
        </label>

        <label className="lm-field">
          <span className="lm-field__label">鉴权令牌（可选，仅本机保存）</span>
          <input
            className="lm-field__input"
            type="password"
            autoComplete="off"
            value={draft.token}
            disabled={disabled}
            placeholder="Bearer Token"
            onChange={(event) => patch({ token: event.target.value })}
          />
        </label>

        <label className="lm-field lm-field--check">
          <input
            type="checkbox"
            checked={draft.readOutputs}
            disabled={disabled}
            onChange={(event) => patch({ readOutputs: event.target.checked })}
          />
          <span>回读 Y 区做一致性校验</span>
        </label>
      </div>

      <div className="lm-settings__row">
        <Button size="sm" variant="primary" onClick={handleSave} disabled={disabled || invalid}>
          保存配置
        </Button>
        <Button size="sm" onClick={handleReset} disabled={disabled} icon={<IconReset size={14} />}>
          恢复默认
        </Button>
        {invalid ? (
          <span className="lm-settings__hint lm-settings__hint--error">存在 {Object.keys(errors).length} 个字段未通过校验</span>
        ) : saved ? (
          <span className="lm-settings__hint lm-settings__hint--ok">配置已保存（连接时生效）</span>
        ) : dirty ? (
          <span className="lm-settings__hint">有未保存的修改</span>
        ) : null}
      </div>

      <p className="lm-settings__hint">
        网关需实现：<code>GET /api/health</code>、<code>GET /api/coils?start=…&amp;count=18</code>、
        <code>POST /api/coils</code>，并允许本站跨域（<code>Access-Control-Allow-Origin</code>）。
      </p>
    </div>
  );
}

/* ---------------------------- 串口表单 ---------------------------- */

function SerialForm({ disabled }: { disabled: boolean }) {
  const serial = useStoreSelector(adapterStore, (state) => state.serial);
  const [draft, setDraft] = useState<SerialConfig>(serial);

  useEffect(() => {
    setDraft(serial);
  }, [serial]);

  const commit = (next: Partial<SerialConfig>) => {
    const merged = { ...draft, ...next };
    setDraft(merged);
    updateSerialConfig(next);
  };

  const parseOptional = (value: string): number | undefined => {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : undefined;
  };

  return (
    <div className="lm-settings__form" aria-disabled={disabled}>
      <div className="lm-form-grid">
        <label className="lm-field">
          <span className="lm-field__label">波特率</span>
          <select
            className="lm-field__input"
            value={draft.baudRate}
            disabled={disabled}
            onChange={(event) => commit({ baudRate: Number(event.target.value) })}
          >
            {[9600, 19200, 38400, 57600, 115200].map((rate) => (
              <option key={rate} value={rate}>
                {rate}
              </option>
            ))}
          </select>
        </label>
        <label className="lm-field">
          <span className="lm-field__label">USB VendorId（可选，十进制）</span>
          <input
            className="lm-field__input"
            type="number"
            inputMode="numeric"
            min={0}
            value={draft.vendorId ?? ''}
            disabled={disabled}
            placeholder="例如 4292"
            onChange={(event) => commit({ vendorId: parseOptional(event.target.value) })}
          />
        </label>
        <label className="lm-field">
          <span className="lm-field__label">USB ProductId（可选）</span>
          <input
            className="lm-field__input"
            type="number"
            inputMode="numeric"
            min={0}
            value={draft.productId ?? ''}
            disabled={disabled}
            placeholder="例如 60000"
            onChange={(event) => commit({ productId: parseOptional(event.target.value) })}
          />
        </label>
        <label className="lm-field lm-field--check">
          <input type="checkbox" checked disabled />
          <span>不做协议解析（不解析 Modbus RTU / 厂商协议）</span>
        </label>
      </div>
      <p className="lm-settings__hint">
        连接必须在点击后 10 秒内于浏览器弹窗中选择串口；不自动重连，刷新后需重新授权。
        {serial.baudRate !== DEFAULT_SERIAL_CONFIG.baudRate ? ` 当前：${serial.baudRate} 波特率。` : ''}
      </p>
    </div>
  );
}

/* ---------------------------- 主分区 ---------------------------- */

export function PlcSection() {
  const mode = useStoreSelector(adapterStore, (state) => state.mode);
  const state = useStoreSelector(adapterStore, (state) => state.state);
  const busy = useStoreSelector(adapterStore, (state) => state.busy);
  const lastError = useStoreSelector(adapterStore, (state) => state.lastError);
  const recentErrors = useStoreSelector(adapterStore, (state) => state.recentErrors);
  const lastFallback = useStoreSelector(adapterStore, (state) => state.lastFallback);
  const testResult = useStoreSelector(adapterStore, (state) => state.testResult);
  const gateway = useStoreSelector(adapterStore, (state) => state.gateway);

  const adapters = listAdapters();

  return (
    <section className="lm-settings__section" aria-labelledby="settings-plc-title">
      <header className="lm-settings__section-head">
        <h4 id="settings-plc-title">PLC 连接与适配器</h4>
        <Badge tone={STATUS_TONE[state.status]} dot>
          {STATUS_LABELS[state.status]}
        </Badge>
      </header>

      <div className="lm-settings__modes" role="radiogroup" aria-label="PLC 模式">
        {adapters.map((factory) => {
          const supported = factory.isSupported();
          const active = mode === factory.id;
          return (
            <button
              key={factory.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`lm-mode-card${active ? ' is-active' : ''}`}
              disabled={busy || !supported}
              title={!supported ? factory.unsupportedReason : factory.label}
              onClick={() => requestAdapterMode(factory.id)}
            >
              <span className="lm-mode-card__title">
                {factory.label.replace('（未连接）', '')}
                {!supported ? <Badge tone="neutral">不支持</Badge> : null}
              </span>
              <span className="lm-mode-card__hint">{MODE_HINT[factory.id]}</span>
              {!supported && factory.unsupportedReason ? (
                <span className="lm-mode-card__warn">{factory.unsupportedReason}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <dl className="lm-settings__status">
        <div>
          <dt>当前适配器</dt>
          <dd>{state.modeLabel}</dd>
        </div>
        <div>
          <dt>状态</dt>
          <dd>{STATUS_LABELS[state.status]}</dd>
        </div>
        <div>
          <dt>最近 I/O</dt>
          <dd>{state.lastIoAt ? new Date(state.lastIoAt).toLocaleTimeString('zh-CN') : '—'}</dd>
        </div>
        <div>
          <dt>能力</dt>
          <dd>
            {state.capabilities.readInputs ? '读输入' : ''}
            {state.capabilities.writeOutputs ? ' / 写输出' : ''}
            {state.capabilities.scanCounter ? ' / 扫描计数' : ''}
          </dd>
        </div>
      </dl>

      {state.status === 'fallback' || lastFallback ? (
        <div className="lm-settings__alert lm-settings__alert--warning" role="status">
          <strong>已自动回退模拟 PLC</strong>
          <span>
            原因：{lastFallback?.reason ?? state.fallbackReason ?? '未知'}（来自
            {lastFallback?.from ?? state.fallbackFrom ?? '真实适配器'}）。仿真与演示不受影响。
          </span>
        </div>
      ) : null}

      {lastError && state.status === 'error' ? (
        <div className="lm-settings__alert lm-settings__alert--danger" role="alert">
          <strong>最近错误{state.errorKind ? `（${TEST_KIND_LABELS[state.errorKind] ?? state.errorKind}）` : ''}</strong>
          <span>{lastError}</span>
        </div>
      ) : null}

      {recentErrors.length > 0 ? (
        <div className="lm-settings__errors">
          <span className="lm-field__label">最近错误（最多 5 条）</span>
          <ul>
            {recentErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="lm-settings__row">
        <Button size="sm" variant="primary" onClick={() => void testActiveConnection()} disabled={busy}>
          {busy ? '测试中…' : '连接测试'}
        </Button>
        <Button size="sm" onClick={retryAdapter} disabled={busy || (mode === 'mock' && !lastFallback)}>
          重新连接
        </Button>
        <Button size="sm" onClick={() => requestAdapterMode('mock')} disabled={busy || mode === 'mock'}>
          切回模拟 PLC
        </Button>
      </div>

      {testResult ? (
        <p
          className={`lm-settings__hint lm-settings__test-result ${testResult.ok ? 'lm-settings__hint--ok' : 'lm-settings__hint--error'}`}
          role="status"
          data-test-kind={testResult.kind ?? (testResult.ok ? 'ok' : 'unknown')}
        >
          连接测试 {new Date(testResult.at).toLocaleTimeString('zh-CN')}
          {testResult.ok ? '' : ` · 错误类型：${TEST_KIND_LABELS[testResult.kind ?? ''] ?? '未知错误'}`}：{testResult.message}
        </p>
      ) : null}

      <div className="lm-settings__subsection">
        <h5>真实 PLC 网关配置</h5>
        <p className="lm-settings__hint">
          当前保存 <code>{gateway.gatewayUrl}</code>（{gateway.protocol.toUpperCase()}，站号 {gateway.unitId}）。
          配置可随时编辑，保存后在下一次连接 / 切换模式时生效。
        </p>
        <div className="lm-settings__row">
          <Button size="sm" onClick={() => void testActiveConnection('modbus-gateway')} disabled={busy}>
            测试网关
          </Button>
          <span className="lm-settings__hint">只做健康检查：区分「网关无响应」与「协议错误」，不影响当前仿真</span>
        </div>
        <GatewayForm disabled={busy} />
      </div>

      <div className="lm-settings__subsection">
        <h5>Web Serial 配置</h5>
        <SerialForm disabled={busy} />
      </div>

      <p className="lm-settings__hint lm-settings__hint--warn">
        安全声明：本项目不下载梯形图到真实 PLC，也不读取 PLC 内部程序。接入真实网关时，逻辑仍在浏览器内扫描，
        只把输出映像写给网关，仅适合演示「I/O 能打通」，不能用于真实控制。
      </p>
    </section>
  );
}

export default PlcSection;
