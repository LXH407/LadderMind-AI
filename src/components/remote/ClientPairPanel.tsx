import { useEffect, useRef, useState } from 'react';
import Badge from '../common/Badge';
import Button from '../common/Button';
import { toast } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { remoteStore } from '../../store/remoteStore';
import { isPairingCode } from '../../remote/protocol';
import { connectWithCode, disconnectRemote, requestRemoteControl } from '../../remote/session';
import { readPairParams } from '../../remote/qr';

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

function getBarcodeDetector(): BarcodeDetectorCtor | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return typeof ctor === 'function' ? ctor : null;
}

/** 手机端配对面板：手输 6 位码 / 扫码加入 / 连接状态 */
export function ClientPairPanel() {
  const session = useStoreSelector(remoteStore, (state) => state.session);
  const [code, setCode] = useState<string>(() => session.pairingCode ?? readPairParams().code ?? '');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (session.pairingCode && code.length === 0) setCode(session.pairingCode);
  }, [session.pairingCode, code]);

  const stopScan = () => {
    window.clearInterval(timerRef.current);
    timerRef.current = undefined;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setScanning(false);
  };

  useEffect(() => stopScan, []);

  const startScan = async () => {
    const Detector = getBarcodeDetector();
    if (!Detector) {
      setScanError('当前浏览器不支持摄像头扫码，请手动输入 6 位配对码');
      toast('warning', '当前浏览器不支持扫码，请手动输入配对码');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('无法访问摄像头：当前环境不支持 getUserMedia');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanning(true);
      setScanError(null);
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => undefined);
      }
      const detector = new Detector({ formats: ['qr_code'] });
      timerRef.current = window.setInterval(() => {
        const element = videoRef.current;
        if (!element || element.readyState < 2) return;
        detector
          .detect(element)
          .then((results) => {
            const raw = results[0]?.rawValue;
            if (!raw) return;
            let scanned: string | null = null;
            try {
              const url = new URL(raw);
              scanned = url.searchParams.get('pair') ?? url.searchParams.get('code');
            } catch {
              scanned = raw;
            }
            if (scanned && isPairingCode(scanned)) {
              setCode(scanned);
              stopScan();
              connectWithCode(scanned);
              toast('success', `已识别配对码 ${scanned}`);
            }
          })
          .catch(() => undefined);
      }, 400);
    } catch {
      setScanError('摄像头不可用（权限被拒绝或非 HTTPS），请手动输入配对码');
      stopScan();
    }
  };

  const handleJoin = () => {
    const value = code.trim();
    if (!isPairingCode(value)) {
      toast('warning', '请输入 6 位数字配对码');
      return;
    }
    connectWithCode(value);
  };

  const connected = session.connection === 'connected' || session.connection === 'demo';

  if (connected) {
    return (
      <div className="lm-clientpair">
        <div className="lm-clientpair__row">
          <Badge tone={session.connection === 'connected' ? 'success' : 'primary'} dot>
            {session.connection === 'connected' ? '已连接电脑端' : '演示模式（本地）'}
          </Badge>
          <span className="lm-clientpair__detail">{session.statusDetail}</span>
        </div>
        <div className="lm-clientpair__row">
          <span>配对码</span>
          <strong className="lm-mono">{session.pairingCode}</strong>
        </div>
        <div className="lm-clientpair__row">
          <span>电脑端</span>
          <strong>{session.peer?.deviceLabel ?? '电脑端'}</strong>
        </div>
        <div className="lm-clientpair__row">
          <span>权限</span>
          <Badge tone={session.permission === 'control' ? 'success' : 'neutral'} dot>
            {session.permission === 'control' ? '可控制' : '只读'}
          </Badge>
          {session.permission === 'readonly' ? (
            <Button size="sm" variant="ghost" onClick={() => requestRemoteControl()}>
              申请控制权
            </Button>
          ) : null}
        </div>
        <div className="lm-clientpair__actions">
          <Button size="sm" variant="ghost" onClick={() => disconnectRemote()}>
            断开连接
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="lm-clientpair">
      <label className="lm-clientpair__field">
        <span>6 位配对码</span>
        <input
          className="lm-clientpair__input"
          inputMode="numeric"
          pattern="\d{6}"
          maxLength={6}
          placeholder="482913"
          value={code}
          aria-label="配对码"
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          onKeyDown={(event) => {
            if (event.key === 'Enter') handleJoin();
          }}
        />
      </label>
      <div className="lm-clientpair__actions">
        <Button size="md" variant="primary" block disabled={code.length !== 6} onClick={handleJoin}>
          连接电脑端
        </Button>
        <Button size="md" variant="secondary" block onClick={() => (scanning ? stopScan() : void startScan())}>
          {scanning ? '停止扫码' : '扫码连接'}
        </Button>
      </div>
      {scanning ? (
        <div className="lm-clientpair__scanner">
          <video ref={videoRef} playsInline muted aria-label="扫码预览" />
        </div>
      ) : null}
      {scanError ? <p className="lm-clientpair__error">{scanError}</p> : null}
      <p className="lm-clientpair__hint">
        扫码链接形如 <span className="lm-mono">?pair=482913&amp;role=client</span>；也可以直接手输配对码。
        配对后默认只读，首次控制需电脑端确认一次；急停始终可用。
      </p>
    </div>
  );
}

export default ClientPairPanel;
