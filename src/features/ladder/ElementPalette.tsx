import type { ElementKind } from '../../types';
import { ELEMENT_GLYPHS, ELEMENT_KIND_LABELS } from '../../constants/addresses';

const PALETTE_KINDS: ElementKind[] = [
  'NO',
  'NC',
  'COIL',
  'SET',
  'RESET',
  'TON',
  'CTU',
  'CTD',
  'CTUD',
  'CMP',
  'MATH',
  'INTERLOCK',
];

const KIND_HINTS: Record<ElementKind, string> = {
  NO: '常开触点：地址为 1 时导通',
  NC: '常闭触点：地址为 0 时导通',
  COIL: '输出线圈：主干导通时写 1，否则写 0',
  SET: '置位线圈：导通时置 1，之后保持',
  RESET: '复位线圈：导通时清 0，之后保持',
  TON: '接通延时：输入导通后累计到预设时间输出 1',
  CTU: '加计数器：计数输入每个上升沿 CV+1，CV 达到预设值后 Q 置位',
  CTD: '减计数器：计数输入每个上升沿 CV-1，CV 到 0 后 Q 置位',
  CTUD: '加减计数器：同时具备加 / 减计数与复位（v1 梯形图只接一个计数输入）',
  CMP: '比较触点：两侧为字地址或常数，成立时导通（如 MW0 >= 10）',
  MATH: '运算块：母线导通时执行 dst := a op b（ADD / SUB / MUL / DIV / MOV）',
  INTERLOCK: '互锁标注：不参与求值，仅用于渲染与规则检查',
};

interface ElementPaletteProps {
  disabled: boolean;
  onInsert: (kind: ElementKind) => void;
}

/** 12 类元件调色板：点击追加到选中梯级末尾 */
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
