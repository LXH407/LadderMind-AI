import type { ElementKind } from '../../types';
import { ELEMENT_GLYPHS, ELEMENT_KIND_LABELS } from '../../constants/addresses';

const PALETTE_KINDS: ElementKind[] = ['NO', 'NC', 'COIL', 'SET', 'RESET', 'TON', 'INTERLOCK'];

const KIND_HINTS: Record<ElementKind, string> = {
  NO: '常开触点：地址为 1 时导通',
  NC: '常闭触点：地址为 0 时导通',
  COIL: '输出线圈：主干导通时写 1，否则写 0',
  SET: '置位线圈：导通时置 1，之后保持',
  RESET: '复位线圈：导通时清 0，之后保持',
  TON: '接通延时：输入导通后累计到预设时间输出 1',
  INTERLOCK: '互锁标注：不参与求值，仅用于渲染与规则检查',
};

interface ElementPaletteProps {
  disabled: boolean;
  onInsert: (kind: ElementKind) => void;
}

/** 7 类元件调色板：点击追加到选中梯级末尾 */
export function ElementPalette({ disabled, onInsert }: ElementPaletteProps) {
  return (
    <div className="lm-palette" role="group" aria-label="插入元件">
      {PALETTE_KINDS.map((kind) => (
        <button
          key={kind}
          type="button"
          className="lm-palette__item"
          data-kind={kind}
          aria-label={`插入${ELEMENT_KIND_LABELS[kind]}元件`}
          disabled={disabled}
          title={disabled ? '请先暂停或复位再编辑结构' : KIND_HINTS[kind]}
          onClick={() => onInsert(kind)}
        >
          <span className="lm-palette__glyph" aria-hidden="true">
            {ELEMENT_GLYPHS[kind]}
          </span>
          <span className="lm-palette__label">{ELEMENT_KIND_LABELS[kind]}</span>
        </button>
      ))}
    </div>
  );
}

export default ElementPalette;
