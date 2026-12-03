import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const root = dirname(fileURLToPath(import.meta.url));

// The production build gets a strict Content Security Policy. The dev server
// does not, because React Fast Refresh adds an inline script.
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'";

function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
    },
  };
}

// pdf.js loads its JBIG2 and JPEG 2000 decoders with import(folder + name), so
// they keep their names. The dev server gives them from node_modules.
const PDF_DECODERS = ['jbig2_nowasm_fallback.js', 'openjpeg_nowasm_fallback.js'];

function pdfDecoders(): Plugin {
  return {
    name: 'pdf-decoders',
    config(_config, { command }) {
      const folder = command === 'build' ? './pdfjs/' : `/@fs/${resolve(root, 'node_modules/pdfjs-dist/wasm').replace(/\\/g, '/')}/`;
      return { define: { __PDF_DECODERS__: JSON.stringify(folder) } };
    },
    generateBundle() {
      for (const name of PDF_DECODERS) {
        this.emitFile({ type: 'asset', fileName: `pdfjs/${name}`, source: readFileSync(resolve(root, 'node_modules/pdfjs-dist/wasm', name)) });
      }
    },
  };
}

export default defineConfig({
  root: resolve(root, 'src/renderer'),
  base: './',
  plugins: [react(), contentSecurityPolicy(), pdfDecoders()],
  // The standard fonts and character maps of pdf.js, which the app bundles as data.
  assetsInclude: ['**/*.pfb', '**/*.bcmap'],
  build: {
    outDir: resolve(root, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    chunkSizeWarningLimit: 4000,
    // The app page and the small update window that shows at start-up.
    rollupOptions: {
      input: {
        index: resolve(root, 'src/renderer/index.html'),
        updater: resolve(root, 'src/renderer/updater.html'),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    root,
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
