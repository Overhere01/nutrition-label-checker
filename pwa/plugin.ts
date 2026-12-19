import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/**
 * Public files cached on install, besides the built bundle. Samples are left out (fetched when
 * used). Paths are relative to the service worker, so the build works at / and under a folder.
 */
const PUBLIC_PRECACHE = ['manifest.webmanifest', ...readdirSync(new URL('../public/icons/', import.meta.url)).map((f) => `icons/${f}`)];

/**
 * Writes dist/sw.js at build time with the exact list of built files to cache, and a version
 * that changes whenever any of them does, so an installed app updates after every rebuild.
 */
export function serviceWorker(): Plugin {
  return {
    name: 'label-checker-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const built = Object.values(bundle)
        .map((file) => file.fileName)
        .filter((name) => /\.(js|css)$/.test(name) && !name.endsWith('.map') && !name.startsWith('tesseract/'));
      const precache = ['./', ...built.sort(), ...PUBLIC_PRECACHE];
      const hash = createHash('sha256');
      for (const file of Object.values(bundle)) hash.update(file.fileName).update(file.type === 'chunk' ? file.code : file.source);
      for (const name of PUBLIC_PRECACHE) hash.update(readFileSync(new URL(`../public/${name}`, import.meta.url)));
      const template = readFileSync(new URL('./sw.template.js', import.meta.url), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__PRECACHE__', JSON.stringify(precache, null, 2)),
      });
    },
  };
}
