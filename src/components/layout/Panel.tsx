import type { ReactNode } from 'react';

interface PanelProps {
  title: string;
  hint?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** 四窗口统一面板外壳：标题栏 + 内容区 + 状态条 */
export function Panel({ title, hint, actions, footer, children, className }: PanelProps) {
  return (
    <section className={className ? `lm-panel ${className}` : 'lm-panel'}>
      <header className="lm-panel__header">
        <div className="lm-panel__titles">
          <h2 className="lm-panel__title">{title}</h2>
          {hint ? <span className="lm-panel__hint">{hint}</span> : null}
        </div>
        {actions ? <div className="lm-panel__actions">{actions}</div> : null}
      </header>
      <div className="lm-panel__body">{children}</div>
      {footer ? <footer className="lm-panel__footer">{footer}</footer> : null}
    </section>
  );
}

export default Panel;
