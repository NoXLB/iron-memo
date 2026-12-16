import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base is required for GitHub Pages subpath deployment.
// Routing uses hash URLs (#/, #/exercise/:id), so no server rewrite is needed.
export default defineConfig({
  base: './',
  plugins: [react()],
});
