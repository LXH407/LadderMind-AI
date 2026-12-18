import type { ReactNode } from 'react';

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'outline';

interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
  title?: string;
}

export function Badge({ tone = 'neutral', dot = false, children, className, title }: BadgeProps) {
  const classes = ['lm-badge', `lm-badge--${tone}`];
  if (className) classes.push(className);

  return (
    <span className={classes.join(' ')} title={title}>
      {dot ? <span className="lm-badge__dot" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export default Badge;
