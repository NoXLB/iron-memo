import { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check } from 'lucide-react';
import { MOTION, TOAST_DURATION_MS } from '../constants/motion';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastState {
  message: string;
  action?: ToastAction;
  durationMs?: number;
}

interface ToastProps {
  toast: ToastState | null;
  onDismiss: () => void;
}

/** 顶部轻量 Capsule Toast：默认停留 1.8s，带操作按钮时停留 3.8s；尊重减弱动效 */
export function Toast({ toast, onDismiss }: ToastProps) {
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!toast) return;
    const ms = toast.durationMs ?? (toast.action ? 3800 : TOAST_DURATION_MS);
    const timer = window.setTimeout(onDismiss, ms);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  return (
    <div
      className="pointer-events-none fixed left-0 right-0 top-3 z-[80] flex justify-center px-4"
      aria-live="polite"
      aria-atomic="true"
    >
      {/* 连续记组时原位更换消息，避免旧的撤销按钮在退出动画中仍可点击。 */}
      <AnimatePresence>
        {toast ? (
          <motion.div
            role="status"
            data-testid="toast"
            className="btn-primary pointer-events-auto flex max-w-[400px] items-center gap-2 rounded-full px-4 py-2 text-[12px] font-medium"
            initial={{ opacity: 0, y: reduce ? 0 : -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduce ? 0 : -8 }}
            transition={reduce ? { duration: 0.01 } : MOTION.toast}
          >
            <Check size={13} strokeWidth={2.2} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 leading-snug">{toast.message}</span>
            {toast.action ? (
              <button
                type="button"
                data-testid="toast-action"
                onClick={() => {
                  const fn = toast.action?.onClick;
                  onDismiss();
                  fn?.();
                }}
                className="shrink-0 rounded-full px-1.5 py-0.5 text-[12px] font-semibold underline underline-offset-2"
              >
                {toast.action.label}
              </button>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
