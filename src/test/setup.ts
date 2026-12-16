import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// 测试统一固定“本地今天”为 2026-12-16（本地时间 09:30，避免 UTC 跨日干扰）。
export const FIXED_TODAY = '2026-12-16';
const FIXED_NOW = new Date(2026, 11, 16, 9, 30, 0, 0);

// jsdom 不实现 matchMedia；Framer Motion 的 useReducedMotion 与主题监听都会调用它。
// 默认返回 matches: false（浅色主题、不减弱动效），测试可按需覆盖。
function installMatchMedia(): void {
  const matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: matchMedia,
  });
}

installMatchMedia();

// jsdom 未实现 createObjectURL / revokeObjectURL（导出备份时使用）；提供可被 spy 替换的桩
if (typeof URL.createObjectURL !== 'function') {
  Object.defineProperty(URL, 'createObjectURL', {
    writable: true,
    configurable: true,
    value: () => 'blob:mock',
  });
}
if (typeof URL.revokeObjectURL !== 'function') {
  Object.defineProperty(URL, 'revokeObjectURL', {
    writable: true,
    configurable: true,
    value: () => undefined,
  });
}

beforeEach(() => {
  installMatchMedia();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(FIXED_NOW);
  window.localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('data-theme');
  window.location.hash = '';
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
