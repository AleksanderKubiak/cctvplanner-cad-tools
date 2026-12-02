import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
// The package's exports do not list its raw WebAssembly files: point at them.
const wasmDir = here('./node_modules/@mlightcad/libredwg-web/wasm/');
const site = here('./site/');

/**
 * Local preview only: serve pages the way the live site does (/tools/x is
 * tools/x.html). The logo and icons belong to the main site and are not part
 * of these tools; set MAIN_SITE_PUBLIC to a folder holding them to see them
 * locally.
 */
function liveLikeUrls(): Plugin {
  const mainPublic = process.env.MAIN_SITE_PUBLIC ?? '';
  const handler = (root: string) => (req: { url?: string }, res: { setHeader(k: string, v: string): void; end(b: Buffer): void }, next: () => void) => {
    const url = (req.url ?? '/').split('?')[0];
    if (mainPublic && /^\/(logos\/|favicon|apple-touch-icon)/.test(url)) {
      const f = path.join(mainPublic, url);
      if (fs.existsSync(f)) { res.setHeader('Content-Type', url.endsWith('.svg') ? 'image/svg+xml' : 'image/png'); res.end(fs.readFileSync(f)); return; }
    }
    if (!path.extname(url) && fs.existsSync(path.join(root, `${url}.html`))) req.url = `${url}.html${(req.url ?? '').slice(url.length)}`;
    next();
  };
  return {
    name: 'live-like-urls',
    configureServer(server) { server.middlewares.use(handler(site)); },
    configurePreviewServer(server) { server.middlewares.use(handler(here('./dist/'))); },
  };
}

export default defineConfig({
  root: site,
  publicDir: here('./public/'),
  plugins: [liveLikeUrls()],
  resolve: {
    alias: [
      { find: /^libredwg-glue$/, replacement: `${wasmDir}libredwg-web.js` },
      { find: /^libredwg-binary/, replacement: `${wasmDir}libredwg-web.wasm` },
    ],
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: here('./dist/'),
    emptyOutDir: true,
    // Next to the pages under /tools, apart from the main site's /assets.
    assetsDir: 'tools/assets',
    assetsInlineLimit: 0,
    // One page per tool and language, written by scripts/pages.mjs.
    rollupOptions: { input: JSON.parse(fs.readFileSync(path.join(site, 'pages.json'), 'utf8')).map((f: string) => path.join(site, f)) },
  },
  server: { port: 5181, strictPort: true },
  preview: { port: 5182, strictPort: true },
});
