import { useEffect, useState } from 'react';
import type { BrokerPresetId } from '../../types';
import Button from '../common/Button';
import { toast } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { remoteStore } from '../../store/remoteStore';
import { BROKER_PRESETS, isValidBrokerUrl } from '../../remote/transportRegistry';
import { setRemoteBroker } from '../../remote/session';

/** 中继地址设置：EMQX 公共 / HiveMQ 公共 / 自有服务器 / 自定义 wss */
export function BrokerSettings() {
  const brokerUrl = useStoreSelector(remoteStore, (state) => state.session.brokerUrl);
  const [preset, setPreset] = useState<BrokerPresetId>('emqx');
  const [url, setUrl] = useState(brokerUrl);

  useEffect(() => {
    setUrl(brokerUrl);
  }, [brokerUrl]);

  const handlePreset = (next: BrokerPresetId) => {
    setPreset(next);
    const found = BROKER_PRESETS.find((item) => item.id === next);
    if (found && found.url) setUrl(found.url);
  };

  const apply = () => {
    const value = url.trim();
    if (!isValidBrokerUrl(value)) {
      toast('danger', '中继地址无效：必须以 wss:// 或 ws:// 开头');
      return;
    }
    setRemoteBroker({ url: value, preset });
    toast('info', '已切换中继地址，正在重新连接');
  };

  return (
    <section className="lm-broker">
      <header className="lm-broker__head">
        <h4>中继地址</h4>
        <span className="lm-broker__hint">默认公共 broker，仅用于演示</span>
      </header>
      <div className="lm-broker__presets" role="group" aria-label="中继预设">
        {BROKER_PRESETS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`lm-broker__preset${preset === item.id ? ' is-active' : ''}`}
            aria-pressed={preset === item.id}
            onClick={() => handlePreset(item.id)}
            title={item.hint}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="lm-broker__row">
        <input
          className="lm-broker__input"
          type="url"
          value={url}
          spellCheck={false}
          placeholder="wss://broker.emqx.io:8084/mqtt"
          aria-label="中继地址"
          onChange={(event) => {
            setUrl(event.target.value);
            setPreset('custom');
          }}
        />
        <Button size="sm" variant="primary" onClick={apply}>
          应用
        </Button>
      </div>
      <p className="lm-broker__note">
        公共 broker 无鉴权、明文传输、任何人可订阅同主题，禁止接入真实设备或生产数据；企业内网请填自建 wss 地址。
      </p>
    </section>
  );
}

export default BrokerSettings;
