import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Writes dist/sw.js with the list of files that make up the app, so it can open offline. */
const serviceWorker = (): Plugin => ({
  name: 'service-worker',
  apply: 'build',
  closeBundle() {
    const hash = (file: string) => createHash('sha256').update(readFileSync(`dist/${file}`)).digest('hex').slice(0, 12);
    const files = ['assets', 'scene'].flatMap((dir) => readdirSync(`dist/${dir}`).map((f) => `${dir}/${f}`));
    const shell = { '/': hash('index.html'), ...Object.fromEntries(files.map((f) => [`/${f}`, hash(f)])) };
    writeFileSync('dist/sw.js', readFileSync('src/sw.js', 'utf8').replace('__SHELL__', () => JSON.stringify(shell)));
  },
});

export default defineConfig({
  plugins: [serviceWorker()],
  server: { port: 5173, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
