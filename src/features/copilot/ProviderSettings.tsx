import { useEffect, useState } from 'react';
import type { AIProviderConfig } from '../../types';
import { keySourceLabel, keySourceHint, resolveCredentials } from '../../ai/keyResolver';

export interface ProviderSettingsProps {
  config: AIProviderConfig;
  onChange: (patch: Partial<AIProviderConfig>) => void;
  onClose: () => void;
}

/** Provider 配置面板：Key 只留在内存，非敏感项写入 settings */
export function ProviderSettings({ config, onChange, onClose }: ProviderSettingsProps) {
  const credentials = resolveCredentials(config);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [model, setModel] = useState(config.model);
  const [apiKey, setApiKey] = useState(config.apiKey);
  const [proxyUrl, setProxyUrl] = useState(config.proxyUrl ?? '');
  const [temperature, setTemperature] = useState(String(config.temperature));
  const [timeoutMs, setTimeoutMs] = useState(String(config.timeoutMs));

  useEffect(() => {
    setBaseUrl(config.baseUrl);
    setModel(config.model);
    setProxyUrl(config.proxyUrl ?? '');
    setTemperature(String(config.temperature));
    setTimeoutMs(String(config.timeoutMs));
  }, [config.baseUrl, config.model, config.proxyUrl, config.temperature, config.timeoutMs]);

  return (
    <div className="lm-copilot__settings" aria-label="AI Provider 设置">
      <div className="lm-copilot__settings-head">
        <span className="lm-copilot__settings-title">AI Provider 设置</span>
        <span className={`lm-copilot__key lm-copilot__key--${credentials.source}`}>
          Key 来源：{keySourceLabel(credentials.source)}
        </span>
        <button type="button" className="lm-copilot__settings-close" onClick={onClose} aria-label="收起设置">
          ×
        </button>
      </div>

      <div className="lm-copilot__settings-grid">
        <label className="lm-field">
          <span>BaseURL</span>
          <input
            type="text"
            value={baseUrl}
            placeholder="https://api.openai.com/v1"
            onChange={(event) => setBaseUrl(event.target.value)}
            onBlur={() => onChange({ baseUrl })}
          />
        </label>
        <label className="lm-field">
          <span>Model</span>
          <input
            type="text"
            value={model}
            placeholder="gpt-4o-mini"
            onChange={(event) => setModel(event.target.value)}
            onBlur={() => onChange({ model })}
          />
        </label>
        <label className="lm-field lm-field--wide">
          <span>API Key（仅内存，不落 localStorage）</span>
          <input
            type="password"
            value={apiKey}
            placeholder="sk-...（留空则自动使用演示模式）"
            autoComplete="off"
            onChange={(event) => setApiKey(event.target.value)}
            onBlur={() => onChange({ apiKey })}
          />
        </label>
        <label className="lm-field lm-field--wide">
          <span>同源代理地址（可选，填了则前端不发 Authorization）</span>
          <input
            type="text"
            value={proxyUrl}
            placeholder="/api/ai/chat 或 https://your-proxy.example.com/v1/chat"
            onChange={(event) => setProxyUrl(event.target.value)}
            onBlur={() => onChange({ proxyUrl })}
          />
        </label>
        <label className="lm-field">
          <span>Temperature</span>
          <input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={temperature}
            onChange={(event) => setTemperature(event.target.value)}
            onBlur={() => onChange({ temperature: Number(temperature) || 0 })}
          />
        </label>
        <label className="lm-field">
          <span>超时（ms）</span>
          <input
            type="number"
            min={3000}
            max={60000}
            step={1000}
            value={timeoutMs}
            onChange={(event) => setTimeoutMs(event.target.value)}
            onBlur={() => onChange({ timeoutMs: Number(timeoutMs) || 20000 })}
          />
        </label>
      </div>

      <p className={`lm-copilot__hint${credentials.source === 'build' ? ' is-warning' : ''}`}>{keySourceHint(credentials.source)}</p>
      <p className="lm-copilot__hint lm-copilot__hint--muted">
        构建时可注入 VITE_AI_API_KEY / VITE_AI_BASE_URL / VITE_AI_MODEL / VITE_AI_PROXY_URL；运行时输入优先于构建内置。
      </p>
    </div>
  );
}

export default ProviderSettings;
