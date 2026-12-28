import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { z } from 'zod';
import { pickerSource } from './picker-source.ts';
import { previewConnectionRoute } from './scripts/e2e-preview-connection.ts';
import { factoryConnectionRoute } from './scripts/factory-connection-route.ts';
import { IMG_SRC_DIRECTIVE } from './window-csp.ts';

// The browser modes get the window's img-src policy (window-csp.ts).
const pageHeaders = { 'Content-Security-Policy': IMG_SRC_DIRECTIVE };

// The dev server answers an address under /app/ with the served app's page, as the daemon does on the share
// listener, so `pnpm dev` shows the phone's screens at /app/inbox under its UI URL. An address with a file
// extension is left to Vite.
const servedAppInDev: Plugin = {
  name: 'tendb-served-app-in-dev',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = req.url?.split('?')[0] ?? '';
      if ((path === '/app' || path.startsWith('/app/')) && !/\.[a-z0-9]+$/i.test(path)) {
        req.url = '/app.html';
      }
      next();
    });
  },
};

// Under `pnpm dev:factory` the page asks the dev server for the daemon's connection on each connect.
const factoryConnectionInDev = (dataDir: string | undefined): Plugin => ({
  name: 'tendb-factory-connection',
  configureServer(server) {
    if (dataDir !== undefined && dataDir !== '')
      server.middlewares.use(factoryConnectionRoute(dataDir));
  },
});

// The e2e's `vite preview` of its one UI build answers that page's connection request with its worker's daemon.
const e2ePreviewConnection: Plugin = {
  name: 'tendb-e2e-preview-connection',
  configurePreviewServer(server) {
    const route = previewConnectionRoute(
      process.env,
      `localhost:${String(server.config.preview.port)}`,
    );
    if (route !== null) server.middlewares.use(route);
  },
};

// The installed app's daemon is opted in to port 1420's origin, so `pnpm dev:factory` stays on it. `pnpm dev`
// and the dev window name the port they picked (scripts/dev.sh).
const factoryDataDir = process.env['TENDB_FACTORY_DATA_DIR'];
const named = process.env['TENDB_UI_PORT'];
const uiPort =
  factoryDataDir !== undefined || named === undefined || named === ''
    ? 1420
    : z.coerce.number().int().min(1).max(65535).parse(named);

// The dev window loads the port it is told, so Vite never takes the next free one. Tauri serves the build
// from ../dist.
export default defineConfig({
  plugins: [
    pickerSource(),
    react(),
    // Babel targets what the build targets. Named here, it also never looks for a browserslist
    // config above the checkout, where a sandbox refuses even a stat.
    babel({ presets: [reactCompilerPreset()], targets: { safari: '18' }, parallel: true }),
    servedAppInDev,
    factoryConnectionInDev(factoryDataDir),
    e2ePreviewConnection,
  ],
  clearScreen: false,
  server: { port: uiPort, strictPort: true, headers: pageHeaders },
  preview: { headers: pageHeaders },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  // The window's web view is macOS's own: Safari 18 on macOS 15, the oldest that `minimumSystemVersion` in
  // src-tauri/tauri.conf.json lets the app open on. Move them together.
  build: { target: 'safari18', sourcemap: true },
});
