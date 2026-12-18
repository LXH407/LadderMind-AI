import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Badge from '../common/Badge';
import IconButton from './IconButton';
import { useStoreSelector } from '../../store/hooks';
import { remoteStore } from '../../store/remoteStore';
import { CONNECTION_LABELS } from '../../constants/addresses';
import ClientPairPanel from './ClientPairPanel';
import PairingCard from './PairingCard';

/** 配对弹窗：电脑端展示码与二维码，手机端展示手输 / 扫码 */
export function PairDialog() {
  const open = useStoreSelector(remoteStore, (state) => state.pairPanelOpen);
  const role = useStoreSelector(remoteStore, (state) => state.session.role);
  const connection = useStoreSelector(remoteStore, (state) => state.session.connection);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  const close = () => remoteStore.dispatch({ type: 'remote/setPairPanel', open: false });

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="lm-modal"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="lm-modal__card" role="dialog" aria-modal="true" aria-label="远程配对与连接日志">
        <header className="lm-modal__head">
          <div className="lm-modal__titles">
            <h3>{role === 'host' ? '手机远程配对' : '连接电脑端'}</h3>
            <Badge tone={connection === 'connected' ? 'success' : connection === 'demo' ? 'primary' : 'neutral'} dot>
              {CONNECTION_LABELS[connection]}
            </Badge>
          </div>
          <IconButton ref={closeRef} label="关闭" onClick={close} />
        </header>
        <div className="lm-modal__body">{role === 'host' ? <PairingCard /> : <ClientPairPanel />}</div>
      </div>
    </div>,
    document.body,
  );
}

export default PairDialog;
