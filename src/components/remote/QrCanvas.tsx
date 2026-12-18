import { useEffect, useRef } from 'react';

interface QrCanvasProps {
  value: string;
  size?: number;
  className?: string;
}

/** 配对二维码：qrcode 动态加载并绘制到 canvas（白底黑码，无 logo 遮挡，保证扫码成功率） */
export function QrCanvas({ value, size = 160, className }: QrCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    let cancelled = false;
    void (async () => {
      try {
        const { toCanvas } = await import('qrcode');
        if (cancelled) return;
        await toCanvas(canvas, value, {
          width: size,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#0f172a', light: '#ffffff' },
        });
      } catch {
        /* 二维码渲染失败不影响手输配对码 */
      }
    })();
    return () => {
      cancelled = true;
    };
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
