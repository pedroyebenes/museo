import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';

const port = Number(process.env.PORT) || 5173;

function buildCatalogBundleJson(rootDir) {
  const catalogDir = join(rootDir, 'public', 'catalog');
  const index = JSON.parse(readFileSync(join(catalogDir, 'index.json'), 'utf8'));
  const authors = {};
  for (const cat of index.categories || []) {
    for (const authorId of cat.authors || []) {
      authors[authorId] = JSON.parse(
        readFileSync(join(catalogDir, 'authors', `${authorId}.json`), 'utf8'),
      );
    }
  }
  return JSON.stringify({ index, authors });
}

function catalogBundlePlugin() {
  let rootDir = process.cwd();
  return {
    name: 'museo-catalog-bundle',
    configResolved(config) {
      rootDir = config.root;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url || '').split('?')[0];
        if (!urlPath.endsWith('/catalog/bundle.json')) return next();
        try {
          const payload = buildCatalogBundleJson(rootDir);
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(payload);
        } catch (err) {
          next(err);
        }
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'catalog/bundle.json',
        source: buildCatalogBundleJson(rootDir),
      });
    },
  };
}

export default defineConfig({
  // Rutas relativas para poder servir el museo desde un subdirectorio (py-labs/museo/).
  base: './',
  plugins: [catalogBundlePlugin()],
  server: {
    host: '0.0.0.0',
    port,
    strictPort: false,
    open: true,
  },
  preview: {
    host: '0.0.0.0',
    port,
    strictPort: false,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
});
