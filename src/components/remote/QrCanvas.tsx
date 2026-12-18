import { useEffect, useRef } from 'react';
import { toCanvas } from 'qrcode';

interface QrCanvasProps {
  value: string;
  size?: number;
  className?: string;
}

/** 配对二维码：qrcode 绘制到 canvas（白底黑码，无 logo 遮挡，保证扫码成功率） */
export function QrCanvas({ value, size = 160, className }: QrCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    void toCanvas(canvas, value, {
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    }).catch(() => undefined);
  }, [value, size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      className={className ? `lm-qr ${className}` : 'lm-qr'}
      role="img"
      aria-label="配对二维码"
    />
  );
}

export default QrCanvas;
