import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  block?: boolean;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  block = false,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const classes = ['lm-btn', `lm-btn--${variant}`, `lm-btn--${size}`];
  if (block) classes.push('lm-btn--block');
  if (className) classes.push(className);

  return (
    <button type={type} className={classes.join(' ')} {...rest}>
      {icon ? (
        <span className="lm-btn__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children ? <span className="lm-btn__label">{children}</span> : null}
    </button>
  );
}

export default Button;
