import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Relative base keeps all built assets valid under a GitHub Pages project subpath.
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      // jsdom 中动画退出不会完成，测试用同步替身；生产构建不使用本配置。
      'framer-motion': fileURLToPath(new URL('./src/test/framer-motion-mock.tsx', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
    // 动作详情/对照表等交互链路较长，并行运行在负载高时 5 秒默认值会误报超时
    testTimeout: 15000,
  },
});
