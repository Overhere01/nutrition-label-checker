/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { serviceWorker } from './pwa/plugin.ts';
import { tesseractFiles } from './pwa/tesseract.ts';

/**
 * `vite build`: the app for the Mac server (npm run app).
 * `vite build --mode pages`: the browser-only app for GitHub Pages, served under
 * /nutrition-label-checker/ (override with PAGES_BASE), reading photos in the browser (.env.pages).
 */
export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? (process.env.PAGES_BASE ?? '/nutrition-label-checker/') : '/',
  build: { outDir: mode === 'pages' ? 'dist-pages' : 'dist' },
  worker: { format: 'es' }, // the reader's pipeline worker (src/app/readerWorker.ts) is an ES module
  plugins: [react(), serviceWorker(), ...(mode === 'pages' ? [tesseractFiles()] : [])],
  test: {
    include: ['src/**/*.test.ts', 'eval/**/*.test.ts', 'server/**/*.test.ts'],
    environment: 'node',
  },
}));
