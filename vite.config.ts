import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base is required for GitHub Pages subpath deployment.
// Routing uses hash URLs (#/, #/exercise/:id), so no server rewrite is needed.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Keep stable dependencies cacheable across app updates without deferring logging UI.
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (/\/node_modules\/(framer-motion|motion-dom|motion-utils)\//.test(id)) return 'motion';
        },
      },
    },
  },
});
