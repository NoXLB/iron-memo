import { createElement, forwardRef, type ReactNode } from 'react';

/**
 * Vitest 专用的 Framer Motion 轻量替身：
 * jsdom 没有真实布局与动画时钟，AnimatePresence 的退出动画会挂起页面切换。
 * 测试关注业务与可访问语义，因此这里同步渲染并过滤掉动效专用 props。
 * 生产构建仍使用真实 framer-motion（见 vite.config.ts）。
 */
const MOTION_PROPS = new Set([
  'initial',
  'animate',
  'exit',
  'transition',
  'layoutId',
  'layout',
  'variants',
  'whileHover',
  'whileTap',
  'whileFocus',
  'whileInView',
  'viewport',
  'onAnimationComplete',
  'onAnimationStart',
  'drag',
  'dragConstraints',
]);

function makeMotionComponent(tag: string) {
  return forwardRef<HTMLElement, Record<string, unknown>>(function MotionMock(props, ref) {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(props)) {
      if (!MOTION_PROPS.has(key)) clean[key] = value;
    }
    return createElement(tag, { ...clean, ref });
  });
}

export const motion = new Proxy(
  {} as Record<string, ReturnType<typeof makeMotionComponent>>,
  {
    get(target, prop: string) {
      if (!(prop in target)) target[prop] = makeMotionComponent(prop);
      return target[prop];
    },
  },
);

export function AnimatePresence({ children }: { children?: ReactNode }) {
  return createElement('div', { style: { display: 'contents' }, 'data-animate-presence': 'mock' }, children);
}

export function MotionConfig({ children }: { children?: ReactNode }) {
  return createElement('div', { style: { display: 'contents' }, 'data-motion-config': 'mock' }, children);
}

export function useReducedMotion(): boolean {
  return false;
}
