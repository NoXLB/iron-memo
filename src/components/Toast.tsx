import { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check } from 'lucide-react';
import { MOTION, TOAST_DURATION_MS } from '../constants/motion';

export interface ToastState {
  id: number;
  message: string;
}

interface ToastProps {
  toast: ToastState | null;
  onDismiss: () => void;
}

/** 顶部轻量 Capsule Toast：停留 1.8s 自动上滑消失；尊重减弱动效 */
export function Toast({ toast, onDismiss }: ToastProps) {
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(onDismiss, TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  return (
    <div
      className="pointer-events-none fixed left-0 right-0 top-3 z-[80] flex justify-center px-4"
      aria-live="polite"
      aria-atomic="true"
    >
      <AnimatePresence>
        {toast ? (
          <motion.div
            key={toast.id}
            role="status"
            data-testid="toast"
            className="btn-primary flex max-w-[380px] items-center gap-1.5 rounded-full px-4 py-2 text-[12px] font-medium"
            initial={{ opacity: 0, y: reduce ? 0 : -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduce ? 0 : -8 }}
            transition={reduce ? { duration: 0.01 } : MOTION.toast}
          >
            <Check size={13} strokeWidth={2.2} aria-hidden="true" />
            <span>{toast.message}</span>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
