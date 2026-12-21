import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// On Windows the shell can report the drive as "d:" while the file watcher reports "D:". Vite compares
// paths case-sensitively, so after a hot update it would load a second copy of every module through
// /@fs/ (with its own, empty store). Pinning the root with an upper-case drive letter avoids that.
const root = fileURLToPath(new URL('.', import.meta.url)).replace(/^[a-z]:/, (d) => d.toUpperCase());

export default defineConfig({
  root,
  base: './',
  server: {
    port: 5173,
    // Live mode (--mode live): the local API server, on the same site so its cookie works.
    // Keep the Host header: the server refuses writes whose Origin doesn't match it.
    proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false } },
  },
});
