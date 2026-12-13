import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const PROTECTED_TOPOLOGY_FILES = new Set([
  '1951.jpg',
  '1962.jpg',
  '1974.jpg',
  '1987.jpg',
  '2002.jpg',
  '2017.jpg',
  '2019.jpg',
]);

function copyStaticSubsitesPlugin() {
  return {
    name: 'copy-static-subsites',
    closeBundle() {
      const root = process.cwd();
      const dist = resolve(root, 'dist');
      mkdirSync(dist, { recursive: true });
      writeFileSync(resolve(dist, '.nojekyll'), '');

      const copyDir = (rel, filter) => {
        const src = resolve(root, rel);
        if (!existsSync(src)) return;
        cpSync(src, resolve(dist, rel), { recursive: true, filter });
      };

      // Copy runtime assets (models, textures, weather, geodata, video, fonts, reference, splats)
      copyDir('assets');
      copyDir('map-sketches');
      // Copy topology/ while respecting topology/.gitignore (protected 1951-2019 aerials)
      copyDir('topology', (srcPath) => {
        const name = srcPath.split('/').pop();
        return !PROTECTED_TOPOLOGY_FILES.has(name);
      });
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: false,
  server: {
    port: 4173,
    strictPort: false,
    fs: {
      allow: ['.'],
    },
  },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat'],
  },
  build: {
    target: 'esnext',
    outDir: 'dist',
    assetsDir: 'bundle',
    sourcemap: false,
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      input: resolve(process.cwd(), 'index.html'),
    },
  },
  plugins: [copyStaticSubsitesPlugin()],
});
