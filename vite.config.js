import { defineConfig } from 'vite';
import { writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Dev only: the icon switcher's "Pick this one" button posts here and the choice lands in icons/chosen.json.
const iconChoice = () => ({
  name: 'icon-choice',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__icons/choose', (req, res) => {
      if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        try {
          const { set, variant } = JSON.parse(body);
          if (!/^[\w-]+$/.test(String(set)) || !/^[\w-]+$/.test(String(variant))) throw new Error('bad name');
          writeFileSync('icons/chosen.json', `${JSON.stringify({ set, variant }, null, 2)}\n`);
          res.end('ok');
        } catch (e) {
          res.statusCode = 400;
          res.end(String(e.message));
        }
      });
    });
  },
});

// The offline shell (src/sw.js): lists what each page needs to start, so a device saves it on first use (the lazy chunks are saved as they
// are used), and puts a build id in sw.js so each build installs a fresh copy. The starter (scripts/pc-starter.js) serves the same file.
const PAGES = ['/', '/index.html', '/classic.html', '/mobile.html', '/mobile-classic.html'];
const offlineShell = () => ({
  name: 'offline-shell',
  apply: 'build',
  enforce: 'post', // after Vite has dropped the empty scripts of style-only chunks: a listed file that is not there fails the whole install
  generateBundle(_, bundle) {
    const need = new Set();
    const add = (name) => {
      const c = bundle[name];
      if (!c || need.has(name)) return;
      need.add(name);
      for (const n of [...(c.imports ?? []), ...(c.viteMetadata?.importedCss ?? []), ...(c.viteMetadata?.importedAssets ?? [])]) add(n);
    };
    for (const c of Object.values(bundle)) if (c.isEntry) add(c.fileName);
    const list = [...PAGES, ...[...need].map((f) => `/${f}`), ...readdirSync('public').map((f) => `/${f}`)];
    this.emitFile({ type: 'asset', fileName: 'sw-precache.json', source: JSON.stringify(list) });
    const id = createHash('sha256').update(list.join(',')).update(readFileSync('src/sw.js')).update(String(Date.now())).digest('hex').slice(0, 12);
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: readFileSync('src/sw.js', 'utf8').replace("const BUILD = '__BUILD__'", `const BUILD = '${id}'`) });
  },
});

export default defineConfig({
  plugins: [iconChoice(), offlineShell()],
  // the desktop app in the nodes design (index.html) and in its previous design (classic.html), and the phone app the same two ways
  // (mobile.html, mobile-classic.html; docs/mobile.md); the server serves them from dist/
  build: { rollupOptions: { input: { main: 'index.html', classic: 'classic.html', mobile: 'mobile.html', 'mobile-classic': 'mobile-classic.html' } } },
  server: {
    port: 5174,
    strictPort: true,
    watch: {
      // data/ holds the browser's profile (Chrome keeps its cookie files locked, and watching one crashed the dev server), saved sessions and logs
      ignored: ['**/src-tauri/**', '**/data/**', '**/sidecars/**/node_modules/**', '**/graphify-out/**', '**/docs/ui-shots/**', '**/.playwright-mcp/**'],
    },
  },
});
