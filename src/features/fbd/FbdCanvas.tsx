/**
 * FBD 画布：平移 / 缩放 / 全览 + 块点击。
 *
 * 交互（第一版刻意收窄）：
 * - 滚轮以光标为中心缩放（0.2× ~ 2.4×），拖拽平移，按钮「＋ / － / 100% / 适应」；
 * - 点击块 → 选中（回调给外层，外层同步梯级 / 元件选择，可一键跳到梯形图）；
 * - **不允许自由拉线重连**：画布不提供端口拖拽，端口只是视觉标记。
 *
 * 移动端：`touch-action: none` 让单指拖拽平移、双指缩放都交给本组件，
 * 画布自身 `overflow: hidden`，不产生页面横向滚动。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FbdBlock, FbdLayout } from './layout';

interface ViewTransform {
  scale: number;
  tx: number;
  ty: number;
}

const MIN_SCALE = 0.2;
const MAX_SCALE = 2.4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** SVG 文本不会自动省略：按块宽估算可容纳字符数后手工截断 */
function fitText(text: string, width: number, fontSize: number): string {
  const budget = Math.max(2, Math.floor((width - 12) / (fontSize * 0.62)));
  const chars = Array.from(text);
  return chars.length <= budget ? text : `${chars.slice(0, Math.max(1, budget - 1)).join('')}…`;
}

interface FbdCanvasProps {
  layout: FbdLayout;
  selectedElementId: string | null;
  onSelectBlock: (block: FbdBlock) => void;
}

export function FbdCanvas({ layout, selectedElementId, onSelectBlock }: FbdCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState<ViewTransform>({ scale: 1, tx: 12, ty: 12 });
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean; active: boolean }>({
    x: 0,
    y: 0,
    tx: 0,
    ty: 0,
    moved: false,
    active: false,
  });
  const [dragging, setDragging] = useState(false);

  const fitScale = useCallback(() => {
    const element = containerRef.current;
    if (!element) return 1;
    const width = element.clientWidth;
    const height = element.clientHeight;
    if (width <= 0 || height <= 0) return 1;
    return Math.min((width - 24) / layout.width, (height - 24) / layout.height, 1);
  }, [layout.width, layout.height]);

  const applyScale = useCallback(
    (scale: number) => {
      const element = containerRef.current;
      const width = element?.clientWidth ?? 0;
      setView({
        scale,
        tx: Math.max(8, (width - layout.width * scale) / 2),
        ty: 8,
      });
    },
    [layout.width],
  );

  /** 「适应」= 真正全览（允许缩到 0.2×） */
  const fit = useCallback(() => {
    applyScale(clamp(fitScale(), MIN_SCALE, MAX_SCALE));
  }, [applyScale, fitScale]);

  // 首次挂载自动全览；但梯级很多时不缩到看不清（保底 0.5×，其余靠拖拽平移）
  const fittedRef = useRef(false);
  useLayoutEffect(() => {
    if (fittedRef.current) return;
    fittedRef.current = true;
    applyScale(clamp(Math.max(0.5, fitScale()), MIN_SCALE, MAX_SCALE));
  }, [applyScale, fitScale]);

  useEffect(() => {
    fittedRef.current = false;
  }, [layout.width]);

  // 原生 wheel 监听：React 的 onWheel 在根节点上是被动监听，无法 preventDefault
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      setView((current) => {
        const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        const scale = clamp(current.scale * factor, MIN_SCALE, MAX_SCALE);
        const ratio = scale / current.scale;
        return { scale, tx: px - (px - current.tx) * ratio, ty: py - (py - current.ty) * ratio };
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const zoomBy = (factor: number) => {
    const element = containerRef.current;
    const width = element?.clientWidth ?? 0;
    const height = element?.clientHeight ?? 0;
    setView((current) => {
      const scale = clamp(current.scale * factor, MIN_SCALE, MAX_SCALE);
      const ratio = scale / current.scale;
      const px = width / 2;
      const py = height / 2;
      return { scale, tx: px - (px - current.tx) * ratio, ty: py - (py - current.ty) * ratio };
    });
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    dragRef.current = { x: event.clientX, y: event.clientY, tx: view.tx, ty: view.ty, moved: false, active: true };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    drag.moved = true;
    setDragging(true);
    setView((current) => ({ ...current, tx: drag.tx + dx, ty: drag.ty + dy }));
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current.active = false;
    setDragging(false);
    (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  };

  const blocks = useMemo(() => layout.rungs.flatMap((rung) => rung.blocks), [layout]);
  const wires = useMemo(() => layout.rungs.flatMap((rung) => rung.wires), [layout]);

  return (
    <div className="lm-fbd__canvas-wrap">
      <div className="lm-fbd__canvas-bar">
        <div className="lm-fbd__canvas-actions">
          <button type="button" className="lm-fbd__zoom-btn" aria-label="缩小 FBD" onClick={() => zoomBy(1 / 1.2)}>
            －
          </button>
          <button type="button" className="lm-fbd__zoom-btn" aria-label="放大 FBD" onClick={() => zoomBy(1.2)}>
            ＋
          </button>
          <button
            type="button"
            className="lm-fbd__zoom-btn lm-fbd__zoom-btn--wide"
            aria-label="恢复 100% 缩放"
            onClick={() => setView({ scale: 1, tx: 8, ty: 8 })}
          >
            100%
          </button>
          <button
            type="button"
            className="lm-fbd__zoom-btn lm-fbd__zoom-btn--wide"
            aria-label="适应画布：全览所有梯级"
            onClick={fit}
          >
            适应
          </button>
        </div>
        <span className="lm-fbd__canvas-hint" data-fbd-zoom={Math.round(view.scale * 100)}>
          缩放 {Math.round(view.scale * 100)}% · 滚轮缩放 / 拖拽平移
        </span>
      </div>

      <div
        ref={containerRef}
        className={`lm-fbd__canvas${dragging ? ' is-dragging' : ''}`}
        data-fbd-canvas
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <svg
          className="lm-fbd__svg"
          width={Math.max(layout.width, 1)}
          height={Math.max(layout.height, 1)}
          viewBox={`0 0 ${Math.max(layout.width, 1)} ${Math.max(layout.height, 1)}`}
          role="img"
          aria-label="功能块图（FBD）自动布局"
          style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})` }}
        >
          {layout.rungs.map((rung) => (
            <g key={rung.rungId} className={`lm-fbd__rung${rung.disabled ? ' is-disabled' : ''}`} data-fbd-rung={rung.order}>
              <rect
                className="lm-fbd__rung-band"
                x={8}
                y={rung.y}
                width={Math.max(layout.width - 16, 40)}
                height={rung.height}
                rx={8}
              />
              <text className="lm-fbd__rung-title" x={18} y={rung.y + 18}>
                {fitText(`${rung.order}. ${rung.comment || '（未命名梯级）'}`, Math.max(layout.width - 40, 120), 11)}
              </text>
              <line className="lm-fbd__rung-rule" x1={18} y1={rung.y + 26} x2={Math.max(layout.width - 18, 40)} y2={rung.y + 26} />
            </g>
          ))}

          {wires.map((wire) => (
            <polyline
              key={wire.id}
              className="lm-fbd__wire"
              points={wire.points.map((point) => `${point.x},${point.y}`).join(' ')}
              fill="none"
            />
          ))}

          {blocks.map((block) => {
            const selected = Boolean(block.elementId) && block.elementId === selectedElementId;
            const classes = [
              'lm-fbd__block',
              `lm-fbd__block--${block.kind}`,
              block.negated ? 'is-negated' : '',
              block.muted ? 'is-muted' : '',
              selected ? 'is-selected' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <g
                key={block.id}
                className={classes}
                data-fbd-block={block.kind}
                data-block-id={block.id}
                data-element-id={block.elementId ?? ''}
                data-element-ids={block.elementIds.join(',')}
                data-operator={block.operator}
                role={block.elementId ? 'button' : undefined}
                tabIndex={block.elementId ? 0 : undefined}
                aria-label={`${block.operator} ${block.title} ${block.subtitle ?? ''}`}
                onClick={(event) => {
                  event.stopPropagation();
                  if (dragRef.current.moved) return;
                  onSelectBlock(block);
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  onSelectBlock(block);
                }}
              >
                <rect className="lm-fbd__block-bg" x={block.x} y={block.y} width={block.w} height={block.h} rx={6} />
                <rect className="lm-fbd__block-tag" x={block.x} y={block.y} width={block.kind === 'or' ? block.w : 34} height={16} rx={5} />
                <text
                  className="lm-fbd__block-operator"
                  x={block.x + (block.kind === 'or' ? block.w / 2 : 17)}
                  y={block.y + 12}
                  textAnchor={block.kind === 'or' ? 'middle' : 'middle'}
                >
                  {block.operator}
                </text>

                {block.kind === 'or' ? (
                  <>
                    {(block.inPorts ?? []).map((portY, index) => (
                      <circle key={`${block.id}-in-${index}`} className="lm-fbd__port" cx={block.x} cy={portY} r={3} />
                    ))}
                    <circle className="lm-fbd__port" cx={block.x + block.w} cy={block.y + block.h / 2} r={3} />
                    <text className="lm-fbd__block-sub" x={block.x + block.w / 2} y={block.y + block.h / 2 + 4} textAnchor="middle">
                      {block.subtitle}
                    </text>
                  </>
                ) : (
                  <>
                    <circle className="lm-fbd__port" cx={block.x} cy={block.y + block.h / 2} r={3} />
                    {!block.sink ? <circle className="lm-fbd__port" cx={block.x + block.w} cy={block.y + block.h / 2} r={3} /> : null}
                    {block.kind === 'call' ? (
                      <>
                        <text className="lm-fbd__block-title" x={block.x + 40} y={block.y + 12} style={{ fontSize: '10px' }}>
                          {fitText(`${block.title} · ${block.subtitle ?? ''}`, block.w - 46, 10)}
                        </text>
                        <text className="lm-fbd__pin lm-fbd__pin--en" x={block.x + 5} y={block.y + block.h / 2 + 12}>
                          EN
                        </text>
                        {block.pins
                          ?.filter((pin) => pin.direction === 'in' && pin.name !== 'EN')
                          .map((pin, index) => (
                            <text key={`in-${pin.name}`} className="lm-fbd__pin" x={block.x + 22} y={block.y + 30 + index * 18}>
                              {fitText(`${pin.name} ${pin.value}`.trim(), block.w / 2 - 14, 10)}
                            </text>
                          ))}
                        {block.pins
                          ?.filter((pin) => pin.direction === 'out')
                          .map((pin, index) => (
                            <text
                              key={`out-${pin.name}`}
                              className="lm-fbd__pin lm-fbd__pin--out"
                              x={block.x + block.w - 8}
                              y={block.y + 30 + index * 18}
                              textAnchor="end"
                            >
                              {fitText(`${pin.name} ${pin.value}`.trim(), block.w / 2 - 6, 10)}
                            </text>
                          ))}
                      </>
                    ) : (
                      <>
                        <text className="lm-fbd__block-title" x={block.x + 8} y={block.y + 30}>
                          {fitText(block.title, block.w, 12)}
                        </text>
                        {block.subtitle ? (
                          <text className="lm-fbd__block-sub" x={block.x + 8} y={block.y + 44}>
                            {fitText(block.subtitle, block.w, 10)}
                          </text>
                        ) : null}
                      </>
                    )}
                  </>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export default FbdCanvas;
