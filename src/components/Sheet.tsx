import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { MOTION } from '../constants/motion';

interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * 底部抽屉：遮罩 opacity 0→1 (180ms)，本体 y 100%→0 (sheetSpring)；
 * 支持点击遮罩、右上角关闭按钮与 Escape 关闭；抽屉内可滚动，软键盘展开时保存按钮可触达。
 */
export function Sheet({ open, title, onClose, children }: SheetProps) {
  const reduce = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  // 软键盘展开（visualViewport 变矮）时，把当前聚焦的输入滚动到可见区域
  useEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    if (!vv) return;
    let timer: number | undefined;
    const fitPanel = () => {
      const panel = panelRef.current;
      if (!panel || vv.scale !== 1) return;
      panel.style.maxHeight = Math.floor(vv.height * 0.9) + 'px';
      panel.style.bottom = Math.max(0, window.innerHeight - vv.height - vv.offsetTop) + 'px';
    };
    const onResize = () => {
      fitPanel();
      window.clearTimeout(timer);
      const active = document.activeElement as HTMLElement | null;
      if (active && panelRef.current?.contains(active)) {
        timer = window.setTimeout(() => {
          if (document.activeElement === active) active.scrollIntoView?.({ block: 'nearest' });
        }, 60);
      }
    };
    vv.addEventListener('resize', onResize);
    fitPanel();
    vv.addEventListener('scroll', fitPanel);
    return () => {
      window.clearTimeout(timer);
      vv.removeEventListener('resize', onResize);
      vv.removeEventListener('scroll', fitPanel);
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-50 flex justify-center" role="presentation">
          <motion.div
            className="absolute inset-0 bg-overlay backdrop-blur-[2px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduce ? { duration: 0 } : { duration: 0.18 }}
            onClick={onClose}
            data-testid="sheet-overlay"
          />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="bg-surface border-subtle absolute bottom-0 left-0 right-0 mx-auto flex max-h-[90dvh] w-full max-w-[440px] flex-col rounded-t-2xl border-t shadow-none"
            style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
            initial={{ y: reduce ? 0 : '100%', opacity: reduce ? 0 : 1 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: reduce ? 0 : '100%', opacity: reduce ? 0 : 1 }}
            transition={reduce ? { duration: 0.01 } : MOTION.sheetSpring}
            data-testid="bottom-sheet"
          >
            <div className="flex shrink-0 flex-col px-4 pt-2">
              <div className="mx-auto h-1 w-9 rounded-full bg-subtle" aria-hidden="true" />
              <div className="mt-1 flex h-10 items-center justify-between">
                <h2 className="text-primary text-[15px] font-semibold tracking-tight">{title}</h2>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭"
                  className="text-secondary card-press -mr-2 flex h-9 w-9 items-center justify-center rounded-full"
                >
                  <X size={18} strokeWidth={1.8} />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(20px+env(safe-area-inset-bottom))]">
              {children}
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** 居中二次确认弹窗（删除、撤销、覆盖等破坏性操作） */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = true,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  return (
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center px-4" role="presentation">
          <motion.div
            className="bg-overlay absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduce ? { duration: 0 } : { duration: 0.15 }}
            onClick={onCancel}
            data-testid="dialog-overlay"
          />
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-label={title}
            className="bg-surface border-subtle relative w-full max-w-[360px] rounded-2xl border p-4 shadow-none"
            initial={{ opacity: 0, scale: reduce ? 1 : 0.97, y: reduce ? 0 : 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: reduce ? 1 : 0.98, y: reduce ? 0 : 6 }}
            transition={reduce ? { duration: 0.01 } : MOTION.snappy}
            data-testid="confirm-dialog"
          >
            <h3 className="text-primary text-[15px] font-semibold tracking-tight">{title}</h3>
            {description ? (
              <div className="text-secondary mt-2 text-[13px] leading-relaxed">{description}</div>
            ) : null}
            <div className="mt-4 flex gap-2.5">
              <button
                type="button"
                onClick={onCancel}
                disabled={busy}
                className="btn-secondary h-10 flex-1 rounded-xl text-[13px] font-medium disabled:opacity-50"
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                onClick={onConfirm}
                disabled={busy}
                className={
                  danger
                    ? 'text-danger bg-danger-soft border-danger h-10 flex-1 rounded-xl border text-[13px] font-semibold disabled:opacity-50'
                    : 'btn-primary h-10 flex-1 rounded-xl text-[13px] font-semibold disabled:opacity-50'
                }
              >
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
