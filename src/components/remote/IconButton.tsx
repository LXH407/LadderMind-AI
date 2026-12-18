import { forwardRef } from 'react';

interface IconButtonProps {
  label: string;
  onClick: () => void;
}

/** 关闭按钮（命中区 ≥44px，可聚焦） */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, onClick },
  ref,
) {
  return (
    <button ref={ref} type="button" className="lm-iconbtn" aria-label={label} title={label} onClick={onClick}>
      <span aria-hidden="true">×</span>
    </button>
  );
});

export default IconButton;
