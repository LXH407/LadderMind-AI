/**
 * 工程视图 · 内存映射（只读）。
 *
 * 数据来自 `compileProject().memoryMap`：区容量 / 高水位、位区与字区、
 * T / C 实例槽、临时栈与总字节数；占用条只用现有设计令牌的实色，不使用渐变。
 */
import type { CompileStats, MemSymbol, MemoryMap, MemSection, MemoryVisibility } from '../../ir/types';

const VISIBILITY_LABEL: Record<MemoryVisibility, string> = {
  SCAN_HEAD_LATCH: '扫描头锁存',
  PREV_SCAN_COMMIT: '读上一扫描末',
  SCAN_END_COMMIT: '扫描末提交',
  IMMEDIATE: '立即可见',
  FRAME_LOCAL: '本帧可见',
};

const WIDTH_LABEL: Record<MemSection['width'], string> = {
  BIT: '位区',
  WORD: '字区',
  INSTANCE: '实例区',
};

interface MemoryMapViewProps {
  memoryMap: MemoryMap;
  stats: CompileStats;
  /** 符号表（数组 / UDT 折叠展示：元素数量 + 字节数） */
  symbols?: MemSymbol[];
}

function ratio(used: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(100, Math.round((used / count) * 100));
}

/** 内存映射：区容量与占用条 + 位区 / 字区 / 实例区 / 临时栈汇总 */
export function MemoryMapView({ memoryMap, stats, symbols = [] }: MemoryMapViewProps) {
  const bitSections = memoryMap.sections.filter((section) => section.width === 'BIT');
  const wordSections = memoryMap.sections.filter((section) => section.width === 'WORD');
  const bitUsed = bitSections.reduce((sum, section) => sum + section.used, 0);
  const bitCount = bitSections.reduce((sum, section) => sum + section.count, 0);
  const wordUsed = wordSections.reduce((sum, section) => sum + section.used, 0);
  const wordCount = wordSections.reduce((sum, section) => sum + section.count, 0);
  const timerSection = memoryMap.sections.find((section) => section.area === 'T');
  const counterSection = memoryMap.sections.find((section) => section.area === 'C');
  const fbSection = memoryMap.sections.find((section) => section.area === 'FB');
  const fbInstances = memoryMap.instances.filter((instance) => instance.area === 'FB');
  const dataSymbols = symbols.filter((symbol) => symbol.elements !== undefined || symbol.members !== undefined);

  const cards: Array<{ key: string; label: string; value: string; hint: string }> = [
    {
      key: 'total-bytes',
      label: '总字节数',
      value: `${memoryMap.totalBytes} B`,
      hint: `含临时栈 ${memoryMap.tempBytes} B`,
    },
    {
      key: 'temp',
      label: '临时槽',
      value: `${memoryMap.tempSlots} 槽`,
      hint: `每槽 8 B · ${memoryMap.tempBytes} B`,
    },
    {
      key: 'timers',
      label: 'T 实例槽',
      value: `${stats.timerInstances} / ${timerSection?.count ?? 0}`,
      hint: '每实例 16 B',
    },
    {
      key: 'counters',
      label: 'C 实例槽',
      value: `${stats.counterInstances} / ${counterSection?.count ?? 0}`,
      hint: '每实例 16 B',
    },
    {
      key: 'fb',
      label: 'FB 实例区',
      value: `${stats.fbInstances} 个 / ${fbSection?.byteLength ?? 0} B`,
      hint: `实例字段 ${stats.fbFields} × 16 B · 按实例路径分配`,
    },
    {
      key: 'bits',
      label: '位区占用',
      value: `${bitUsed} / ${bitCount}`,
      hint: 'I / Q / M / R / S',
    },
    {
      key: 'words',
      label: '字区占用',
      value: `${wordUsed} / ${wordCount}`,
      hint: 'IW / QW / MW',
    },
  ];

  return (
    <section className="lm-eng__panel lm-eng__mem" data-panel="memory">
      <div className="lm-eng__mem-summary">
        {cards.map((card) => (
          <div className="lm-eng__mem-card" key={card.key}>
            <span className="lm-eng__mem-card-label">{card.label}</span>
            <span className="lm-eng__mem-card-value" data-stat={card.key}>
              {card.value}
            </span>
            <span className="lm-eng__mem-card-hint">{card.hint}</span>
          </div>
        ))}
      </div>

      <div className="lm-eng__table-scroll">
        <table className="lm-eng__table lm-eng__table--mem">
          <thead>
            <tr>
              <th scope="col">区</th>
              <th scope="col">类型</th>
              <th scope="col">容量</th>
              <th scope="col">已用</th>
              <th scope="col">占用</th>
              <th scope="col">字节</th>
              <th scope="col">读可见性</th>
              <th scope="col">说明</th>
            </tr>
          </thead>
          <tbody>
            {memoryMap.sections.map((section) => {
              const percent = ratio(section.used, section.count);
              return (
                <tr className="lm-eng__row" key={section.area} data-area={section.area} data-used={section.used}>
                  <td>
                    <span className={`lm-eng__area lm-eng__area--${section.area.toLowerCase()}`}>{section.area}</span>
                  </td>
                  <td>{WIDTH_LABEL[section.width]}</td>
                  <td className="lm-eng__mono">{section.count}</td>
                  <td className="lm-eng__mono" data-cell="used">
                    {section.used}
                  </td>
                  <td>
                    <span className="lm-eng__bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${section.area} 区占用 ${percent}%`}>
                      <span className="lm-eng__bar-fill" style={{ width: `${percent}%` }} />
                    </span>
                    <span className="lm-eng__bar-text">{percent}%</span>
                  </td>
                  <td className="lm-eng__mono">{section.byteLength} B</td>
                  <td>{VISIBILITY_LABEL[section.visibility]}</td>
                  <td className="lm-eng__comment">{section.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {dataSymbols.length > 0 ? (
        <div className="lm-eng__table-scroll" data-panel="data-symbols">
          <table className="lm-eng__table lm-eng__table--mem">
            <thead>
              <tr>
                <th scope="col">数组 / UDT 符号</th>
                <th scope="col">区</th>
                <th scope="col">基址（字段）</th>
                <th scope="col">字节偏移</th>
                <th scope="col">元素 / 字段</th>
                <th scope="col">元素字节</th>
                <th scope="col">总字节</th>
                <th scope="col">说明</th>
              </tr>
            </thead>
            <tbody>
              {dataSymbols.map((symbol) => (
                <tr className="lm-eng__row" key={symbol.symbolId} data-symbol={symbol.symbolId}>
                  <td className="lm-eng__mono">
                    {symbol.path ?? symbol.symbolId}
                    {symbol.arrayRange ? `[${symbol.arrayRange.lower}..${symbol.arrayRange.upper}]` : ''}
                  </td>
                  <td>
                    <span className={`lm-eng__area lm-eng__area--${symbol.area.toLowerCase()}`}>{symbol.area}</span>
                  </td>
                  <td className="lm-eng__mono">{symbol.offset}</td>
                  <td className="lm-eng__mono">{symbol.byteOffset ?? symbol.offset * 16} B</td>
                  <td className="lm-eng__mono">{symbol.elements !== undefined ? `${symbol.elements} 个元素` : `${symbol.members?.length ?? 0} 个字段`}</td>
                  <td className="lm-eng__mono">{symbol.elementBytes ?? '—'}</td>
                  <td className="lm-eng__mono">{Math.round(symbol.bits / 8)} B</td>
                  <td className="lm-eng__comment">
                    {symbol.members?.map((member) => `${member.name}@${member.offset}(${member.typeName})`).join('、') ??
                      (symbol.arrayRange ? `ARRAY[${symbol.arrayRange.lower}..${symbol.arrayRange.upper}] · 步长 ${symbol.stride ?? 1}` : '—')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {fbInstances.length > 0 ? (
        <div className="lm-eng__table-scroll" data-panel="fb-instances">
          <table className="lm-eng__table lm-eng__table--mem">
            <thead>
              <tr>
                <th scope="col">FB 实例路径</th>
                <th scope="col">FB 类型</th>
                <th scope="col">所属 POU</th>
                <th scope="col">字段基址</th>
                <th scope="col">字节偏移</th>
                <th scope="col">字节数</th>
                <th scope="col">字段</th>
              </tr>
            </thead>
            <tbody>
              {fbInstances.map((instance) => (
                <tr className="lm-eng__row" key={instance.symbolId} data-instance={instance.path ?? instance.symbolId}>
                  <td className="lm-eng__mono">{instance.path ?? instance.symbolId}</td>
                  <td className="lm-eng__mono">{instance.fbTypeId}</td>
                  <td>{instance.ownerPou ?? '—'}</td>
                  <td className="lm-eng__mono">{instance.baseField ?? '—'}</td>
                  <td className="lm-eng__mono">{instance.byteOffset} B</td>
                  <td className="lm-eng__mono">{instance.sizeBytes} B</td>
                  <td className="lm-eng__comment">
                    {instance.fields.map((field) => `${field.name}@${field.offset}`).join('、') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

export default MemoryMapView;
