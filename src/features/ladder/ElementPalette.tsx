import type { ElementKind, MathOperator } from '../../types';
import { ELEMENT_GLYPHS, ELEMENT_KIND_LABELS } from '../../constants/addresses';
import { MATH_OPERATOR_LABELS } from '../../utils/address';

interface PaletteEntry {
  /** 元件种类；MATH 的细分运算符放在 mathOp */
  kind: ElementKind;
  mathOp?: MathOperator;
  label: string;
  glyph: string;
  hint: string;
}

/** 触点 / 线圈 */
const CONTACT_ENTRIES: PaletteEntry[] = [
  { kind: 'NO', label: ELEMENT_KIND_LABELS.NO, glyph: ELEMENT_GLYPHS.NO, hint: '常开触点：地址为 1 时导通' },
  { kind: 'NC', label: ELEMENT_KIND_LABELS.NC, glyph: ELEMENT_GLYPHS.NC, hint: '常闭触点：地址为 0 时导通' },
  { kind: 'COIL', label: ELEMENT_KIND_LABELS.COIL, glyph: ELEMENT_GLYPHS.COIL, hint: '输出线圈：主干导通时写 1，否则写 0' },
  { kind: 'SET', label: ELEMENT_KIND_LABELS.SET, glyph: ELEMENT_GLYPHS.SET, hint: '置位线圈：导通时置 1，之后保持' },
  { kind: 'RESET', label: ELEMENT_KIND_LABELS.RESET, glyph: ELEMENT_GLYPHS.RESET, hint: '复位线圈：导通时清 0，之后保持' },
  { kind: 'CMP', label: ELEMENT_KIND_LABELS.CMP, glyph: ELEMENT_GLYPHS.CMP, hint: '比较触点：两侧为字地址或常数，成立时导通（如 MW0 >= 10）' },
  { kind: 'INTERLOCK', label: ELEMENT_KIND_LABELS.INTERLOCK, glyph: ELEMENT_GLYPHS.INTERLOCK, hint: '互锁标注：不参与求值，仅用于渲染与规则检查' },
];

/** 定时器 / 计数器 / 功能块 */
const BLOCK_ENTRIES: PaletteEntry[] = [
  { kind: 'TON', label: ELEMENT_KIND_LABELS.TON, glyph: ELEMENT_GLYPHS.TON, hint: '接通延时：IN 导通并保持 PT 后 Q=1，IN 断开立即复位' },
  { kind: 'TOF', label: ELEMENT_KIND_LABELS.TOF, glyph: ELEMENT_GLYPHS.TOF, hint: '断电延时：IN 断开后 Q 继续保持 PT 时间再断开' },
  { kind: 'TP', label: ELEMENT_KIND_LABELS.TP, glyph: ELEMENT_GLYPHS.TP, hint: '脉冲：IN 上升沿输出一个宽度为 PT 的单脉冲' },
  { kind: 'TONR', label: ELEMENT_KIND_LABELS.TONR, glyph: ELEMENT_GLYPHS.TONR, hint: '保持型接通延时：IN 断开保持累计时间，RESET 清零' },
  { kind: 'CTU', label: ELEMENT_KIND_LABELS.CTU, glyph: ELEMENT_GLYPHS.CTU, hint: '加计数器：计数输入每个上升沿 CV+1，CV 达到预设值后 Q 置位' },
  { kind: 'CTD', label: ELEMENT_KIND_LABELS.CTD, glyph: ELEMENT_GLYPHS.CTD, hint: '减计数器：计数输入每个上升沿 CV-1，CV 到 0 后 Q 置位' },
  { kind: 'CTUD', label: ELEMENT_KIND_LABELS.CTUD, glyph: ELEMENT_GLYPHS.CTUD, hint: '加减计数器：同时具备加 / 减计数与复位（v2 梯形图只接一个计数输入）' },
  { kind: 'PID', label: ELEMENT_KIND_LABELS.PID, glyph: ELEMENT_GLYPHS.PID, hint: 'PID 功能块：PV/SP 为字地址，MV 写 QW / MW；支持手动/自动与输出限幅' },
  { kind: 'CALL', label: ELEMENT_KIND_LABELS.CALL, glyph: ELEMENT_GLYPHS.CALL, hint: '功能块调用：实例名 : FB 类型 + 引脚绑定（内建 TON/CTU/PID 与自定义 FB 同一语义）' },
];

/** 运算块（每项插入 MATH 并预选运算符） */
const MATH_ENTRIES: PaletteEntry[] = [
  { kind: 'MATH', mathOp: 'ADD', label: 'ADD', glyph: '+', hint: '加法：dst := a + b' },
  { kind: 'MATH', mathOp: 'SUB', label: 'SUB', glyph: '−', hint: '减法：dst := a - b' },
  { kind: 'MATH', mathOp: 'MUL', label: 'MUL', glyph: '×', hint: '乘法：dst := a × b' },
  { kind: 'MATH', mathOp: 'DIV', label: 'DIV', glyph: '÷', hint: '除法：dst := a ÷ b，除数为 0 时运行期报 R1001' },
  { kind: 'MATH', mathOp: 'MOD', label: 'MOD', glyph: '%', hint: '取余：dst := a MOD b（整数），除数为 0 时运行期报 R1001' },
  { kind: 'MATH', mathOp: 'MOV', label: 'MOV', glyph: ':=', hint: '传送：dst := a' },
  { kind: 'MATH', mathOp: 'NEG', label: 'NEG', glyph: '±', hint: '取负：dst := -a' },
  { kind: 'MATH', mathOp: 'ABS', label: 'ABS', glyph: '|a|', hint: '绝对值：dst := |a|' },
  { kind: 'MATH', mathOp: 'CONV', label: 'CONV', glyph: '⇄', hint: '类型转换：按目标变量类型在 INT / DINT / REAL 间转换，越界钳制并报 R1006' },
  { kind: 'MATH', mathOp: 'SHL', label: 'SHL', glyph: '<<', hint: '字级左移：dst := a << b（0 ~ 15 位）' },
  { kind: 'MATH', mathOp: 'SHR', label: 'SHR', glyph: '>>', hint: '字级逻辑右移：dst := a >> b（0 ~ 15 位）' },
  { kind: 'MATH', mathOp: 'ROL', label: 'ROL', glyph: '⟲', hint: '16 位循环左移：dst := ROL(a, b)' },
  { kind: 'MATH', mathOp: 'ROR', label: 'ROR', glyph: '⟳', hint: '16 位循环右移：dst := ROR(a, b)' },
];

interface ElementPaletteProps {
  disabled: boolean;
  onInsert: (kind: ElementKind, mathOp?: MathOperator) => void;
}

/** 元件选择器：触点 / 功能块 / 运算三组，点击追加到选中梯级末尾 */
export function ElementPalette({ disabled, onInsert }: ElementPaletteProps) {
  const renderEntry = (entry: PaletteEntry) => {
    const key = `${entry.kind}:${entry.mathOp ?? ''}`;
    const title = disabled ? '请先暂停或复位再编辑结构' : entry.hint;
    return (
      <button
        key={key}
        type="button"
        className="lm-palette__item"
        data-kind={entry.kind}
        data-math-op={entry.mathOp}
        aria-label={`插入${entry.mathOp ? MATH_OPERATOR_LABELS[entry.mathOp] : ELEMENT_KIND_LABELS[entry.kind]}元件`}
        disabled={disabled}
        title={title}
        onClick={() => onInsert(entry.kind, entry.mathOp)}
      >
        <span className="lm-palette__glyph" aria-hidden="true">
          {entry.glyph}
        </span>
        <span className="lm-palette__label">{entry.label}</span>
      </button>
    );
  };

  return (
    <div className="lm-palette" role="group" aria-label="插入元件">
      {/* 单行横向滚动：面板高度有限（桌面 429px），三组竖排会把梯级列表挤出可视区 */}
      <div className="lm-palette__row" role="group" aria-label="触点与线圈">
        {CONTACT_ENTRIES.map(renderEntry)}
      </div>
      <span className="lm-palette__divider" aria-hidden="true" />
      <div className="lm-palette__row" role="group" aria-label="定时器与功能块">
        {BLOCK_ENTRIES.map(renderEntry)}
      </div>
      <span className="lm-palette__divider" aria-hidden="true" />
      <div className="lm-palette__row" role="group" aria-label="运算与移位">
        {MATH_ENTRIES.map(renderEntry)}
      </div>
    </div>
  );
}

export default ElementPalette;
