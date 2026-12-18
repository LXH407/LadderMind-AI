import { useStoreSelector } from '../../store/hooks';
import { uiStore } from '../../store/uiStore';

export function ToastViewport() {
  const toasts = useStoreSelector(uiStore, (state) => state.toasts);

  if (toasts.length === 0) return null;

  return (
    <div className="lm-toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`lm-toast lm-toast--${toast.tone}`}>
          <span className="lm-toast__bar" aria-hidden="true" />
          <span className="lm-toast__text">{toast.message}</span>
          <button
            type="button"
            className="lm-toast__close"
            aria-label="关闭提示"
            onClick={() => uiStore.dispatch({ type: 'ui/dismissToast', id: toast.id })}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

export default ToastViewport;
