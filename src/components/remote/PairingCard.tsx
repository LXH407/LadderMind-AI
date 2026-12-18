import Badge from '../common/Badge';
import Button from '../common/Button';
import { useStoreSelector } from '../../store/hooks';
import { remoteStore } from '../../store/remoteStore';
import { buildPairUrl } from '../../remote/qr';
import { disconnectRemote, grantRemoteControl, refreshPairingCode, reconnectRemote, revokeRemoteControl } from '../../remote/session';
import BrokerSettings from './BrokerSettings';
import ConnectionLogList from './ConnectionLogList';
import PairingCode from './PairingCode';
import QrCanvas from './QrCanvas';
import { CONNECTION_LABELS } from '../../constants/addresses';
import { formatClock } from '../../utils/time';

const TRANSPORT_LABELS: Record<string, string> = {
  mqtt: 'MQTT over WebSocket',
  broadcast: '本地通道（BroadcastChannel）',
  'local-demo': '本地演示回环',
};

/** 电脑端配对卡：6 位码 + 二维码 + 权限开关 + 中继设置 + 连接日志 */
export function PairingCard() {
  const session = useStoreSelector(remoteStore, (state) => state.session);
  const permissionRequest = useStoreSelector(remoteStore, (state) => state.permissionRequest);
  const pairUrl = session.pairingCode ? buildPairUrl(session.pairingCode) : '';
  const connected = session.connection === 'connected' || session.connection === 'demo';

  return (
    <div className="lm-paircard">
      <div className="lm-paircard__top">
        <div className="lm-paircard__code">
          <span className="lm-paircard__label">配对码（点击复制）</span>
          <PairingCode code={session.pairingCode} size="lg" onCopy={pairUrl || undefined} />
          <span className="lm-paircard__meta">
            {session.codeExpiresAt ? `有效期至 ${formatClock(session.codeExpiresAt)}` : '尚未生成'}
            {' · '}
            {CONNECTION_LABELS[session.connection]}
          </span>
        </div>
        <div className="lm-paircard__qr">
          {pairUrl ? <QrCanvas value={pairUrl} size={160} /> : null}
          <span className="lm-paircard__qr-hint">手机扫码直达远程端</span>
        </div>
      </div>

      <div className="lm-paircard__status">
        <div className="lm-paircard__row">
          <span>通道</span>
          <strong>{TRANSPORT_LABELS[session.transportId] ?? session.transportId}</strong>
        </div>
        <div className="lm-paircard__row">
          <span>对端设备</span>
          <strong>{session.peer ? session.peer.deviceLabel : '等待手机扫码'}</strong>
        </div>
        <div className="lm-paircard__row">
          <span>权限</span>
          <Badge tone={session.permission === 'control' ? 'success' : 'neutral'} dot>
            {session.permission === 'control' ? '可控' : '只读'}
          </Badge>
        </div>
        <div className="lm-paircard__row">
          <span>状态</span>
          <span className="lm-paircard__detail">{session.statusDetail}</span>
        </div>
      </div>

      {permissionRequest ? (
        <p className="lm-paircard__notice">
          {permissionRequest.deviceLabel} 正在申请控制权，请在上方确认条中处理。
        </p>
      ) : null}

      <div className="lm-paircard__switches" role="group" aria-label="远程权限">
        <button
          type="button"
          className={`lm-perm-btn${session.permission === 'readonly' ? ' is-active' : ''}`}
          aria-pressed={session.permission === 'readonly'}
          onClick={() => revokeRemoteControl()}
        >
          只读（仍可急停）
        </button>
        <button
          type="button"
          className={`lm-perm-btn${session.permission === 'control' ? ' is-active' : ''}`}
          aria-pressed={session.permission === 'control'}
          onClick={() => grantRemoteControl()}
        >
          允许控制
        </button>
      </div>

      <div className="lm-paircard__actions">
        <Button size="sm" onClick={() => refreshPairingCode()}>
          更换配对码
        </Button>
        {connected ? (
          <Button size="sm" variant="ghost" onClick={() => disconnectRemote()}>
            断开会话
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => reconnectRemote()}>
            重新连接
          </Button>
        )}
      </div>

      <BrokerSettings />
      <section className="lm-paircard__logs">
        <header className="lm-paircard__logs-head">
          <h4>连接日志</h4>
          <span>指令 / 配对 / 权限 / 急停</span>
        </header>
        <ConnectionLogList limit={6} compact />
      </section>

      <p className="lm-paircard__safety">
        演示用途 · 公共 MQTT 通道 · 请勿连接真实设备。配对码 30 分钟有效，请勿在公开场合投屏。
      </p>
    </div>
  );
}

export default PairingCard;
