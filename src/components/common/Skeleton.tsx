/**
 * 懒加载占位骨架。
 *
 * 约定：任何按需加载的「面板级」模块在下载期间都必须渲染这里的一种骨架，
 * 不允许返回 null 造成白屏（见 docs/design.md 2.4 与 README「首屏体积预算」）。
 * 骨架只用纯 CSS 渐变，不引入图片，自身体积 < 1KB。
 */

interface PanelSkeletonProps {
  /** 骨架行数（默认 4） */
  rows?: number;
  /** 说明文字，例如「正在加载变量表…」 */
  label?: string;
  className?: string;
}

/** 面板内嵌骨架：梯形图侧栏 / 局部变量 / ST 编辑器等 */
export function PanelSkeleton({ rows = 4, label, className = '' }: PanelSkeletonProps) {
  return (
    <div className={`lm-skeleton${className ? ` ${className}` : ''}`} role="status" aria-live="polite" aria-busy="true">
      <span className="lm-skeleton__label">{label ?? '正在加载…'}</span>
      <div className="lm-skeleton__bars">
        {Array.from({ length: rows }).map((_, index) => (
          <span key={index} className="lm-skeleton__bar" style={{ width: `${92 - index * 9}%` }} />
        ))}
      </div>
    </div>
  );
}

/** 浮层骨架：设置 / 工程视图 / 功能块库等对话框 */
export function OverlaySkeleton({ label }: { label: string }) {
  return (
    <div className="lm-skeleton-overlay" role="status" aria-live="polite" aria-busy="true">
      <div className="lm-skeleton-overlay__card">
        <span className="lm-skeleton-overlay__label">{label}</span>
        <div className="lm-skeleton__bars">
          {[88, 72, 80, 64, 76].map((width, index) => (
            <span key={index} className="lm-skeleton__bar" style={{ width: `${width}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}

export default PanelSkeleton;
