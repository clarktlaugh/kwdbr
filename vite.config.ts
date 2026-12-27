import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
