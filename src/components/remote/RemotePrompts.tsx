import { createPortal } from 'react-dom';
import Button from '../common/Button';
import { useStoreSelector } from '../../store/hooks';
import { logStore } from '../../store/logStore';
import { remoteStore } from '../../store/remoteStore';
import {
  confirmPendingRemoteCommand,
  denyRemoteControl,
  grantRemoteControl,
  releaseRemoteEstop,
} from '../../remote/session';
import { formatClock } from '../../utils/time';

/** 全局急停条：电脑端与手机端都可见（急停最高优先级） */
export function EstopBanner() {
  const estop = useStoreSelector(remoteStore, (state) => state.estop);
  const role = useStoreSelector(remoteStore, (state) => state.session.role);
  const transport = useStoreSelector(remoteStore, (state) => state.session.transportId);
  const estops = useStoreSelector(logStore, (state) => state.estops);
  const setPairPanel = (open: boolean) => remoteStore.dispatch({ type: 'remote/setPairPanel', open });

  if (!estop.latched) return null;
  const record = estops.find((item) => item.id === estop.recordId);
  const canRelease = role === 'host' || transport === 'local-demo';
  const sourceText =
    role === 'host'
      ? estop.source === 'remote'
        ? `手机远程${record?.deviceLabel ? ` · ${record.deviceLabel}` : ''}`
        : '电脑端'
      : estop.source === 'remote'
        ? '本机（手机端）触发'
        : '电脑端触发';

  return createPortal(
    <div className="lm-estop" role="alert" aria-live="assertive">
      <span className="lm-estop__dot" aria-hidden="true" />
      <div className="lm-estop__text">
        <strong>急停已触发 · 输出全部断开</strong>
        <span>
          {sourceText}
          {record ? ` · 扫描 #${record.snapshot.scanCount}` : ''}
          {record && record.snapshot.activeOutputs.length > 0
            ? ` · 当时得电 ${record.snapshot.activeOutputs.join('/')}`
            : ' · 当时无输出得电'}
          {record ? ` · 触发于 ${formatClock(record.at)}` : ''}
        </span>
      </div>
      <div className="lm-estop__actions">
        <Button size="sm" variant="ghost" onClick={() => setPairPanel(true)}>
          查看审计
        </Button>
        {canRelease ? (
          <Button size="sm" variant="secondary" onClick={() => releaseRemoteEstop()}>
            解除急停
          </Button>
        ) : (
          <span className="lm-estop__hint">请在电脑端解除</span>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** 电脑端：手机端首次控制需当面确认一次（本次会话有效） */
export function PermissionPrompt() {
  const request = useStoreSelector(remoteStore, (state) => state.permissionRequest);
  const role = useStoreSelector(remoteStore, (state) => state.session.role);
  if (!request || role !== 'host') return null;

  return createPortal(
    <div className="lm-prompt" role="dialog" aria-label="远程控制权确认">
      <div className="lm-prompt__text">
        <strong>{request.deviceLabel} 请求远程控制权</strong>
        <span>允许后本次配对会话内有效；急停不受权限限制。</span>
      </div>
      <div className="lm-prompt__actions">
        <Button size="sm" variant="ghost" onClick={() => denyRemoteControl('电脑端拒绝了远程控制权')}>
          拒绝
        </Button>
        <Button size="sm" variant="primary" onClick={() => grantRemoteControl()}>
          允许本次会话
        </Button>
      </div>
    </div>,
    document.body,
  );
}

/** 真实 PLC 模式：远程指令需电脑端二次确认 */
export function RealPlcConfirm() {
  const confirm = useStoreSelector(remoteStore, (state) => state.pendingConfirm);
  const role = useStoreSelector(remoteStore, (state) => state.session.role);
  if (!confirm || role !== 'host') return null;

  return createPortal(
    <div className="lm-prompt lm-prompt--warning" role="dialog" aria-label="真实 PLC 二次确认">
      <div className="lm-prompt__text">
        <strong>真实 PLC 模式：确认执行远程指令</strong>
        <span>
          来自 {confirm.deviceLabel} 的 {confirm.type} 指令 · {formatClock(confirm.at)}
          （真实 PLC 未连接时该指令只作用于模拟仿真）
        </span>
      </div>
      <div className="lm-prompt__actions">
        <Button size="sm" variant="ghost" onClick={() => confirmPendingRemoteCommand(false)}>
          拒绝
        </Button>
        <Button size="sm" variant="primary" onClick={() => confirmPendingRemoteCommand(true)}>
          确认执行
        </Button>
      </div>
    </div>,
    document.body,
  );
}

export default EstopBanner;
