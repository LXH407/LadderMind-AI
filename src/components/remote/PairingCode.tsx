import { useState } from 'react';
import { toast } from '../../store/actions';

interface PairingCodeProps {
  code: string | null;
  size?: 'md' | 'lg';
  onCopy?: string;
}

/** 6 位配对码大字展示（可点击复制，保证扫不出码时也能手输） */
export function PairingCode({ code, size = 'md', onCopy }: PairingCodeProps) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!code) return;
    const text = onCopy ?? code;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      toast('success', onCopy ? '配对链接已复制' : '配对码已复制');
    } catch {
      toast('warning', '复制失败，请手动记录配对码');
    }
  };

  const digits = code ? code.split('') : ['–', '–', '–', '–', '–', '–'];

  return (
    <button
      type="button"
      className={`lm-paircode lm-paircode--${size}${copied ? ' is-copied' : ''}`}
      onClick={() => void copy()}
      disabled={!code}
      title={code ? '点击复制' : '尚未生成配对码'}
    >
      {digits.map((digit, index) => (
        <span key={index} className="lm-paircode__digit">
          {digit}
        </span>
      ))}
    </button>
  );
}

export default PairingCode;
