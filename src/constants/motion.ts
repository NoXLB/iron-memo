/** DESIGN_SPEC.md §6 统一缓动与弹簧参数；动效时长控制在 150–280ms（按压缩放 100ms） */
export const MOTION = {
  snappy: { duration: 0.18, ease: [0.2, 0, 0, 1] as const },
  fast: { duration: 0.15, ease: 'easeOut' as const },
  pageIn: { duration: 0.22, ease: 'easeOut' as const },
  pageOut: { duration: 0.18, ease: 'easeOut' as const },
  sheetSpring: { type: 'spring' as const, stiffness: 420, damping: 36, mass: 0.9 },
  pillSpring: { type: 'spring' as const, stiffness: 500, damping: 38 },
  toast: { duration: 0.22, ease: [0.2, 0, 0, 1] as const },
  themeIcon: { duration: 0.2, ease: 'easeOut' as const },
} as const;

export const TOAST_DURATION_MS = 1800;
