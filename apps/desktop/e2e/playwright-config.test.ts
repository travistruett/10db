import { readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const WebServer = z.object({
  command: z.string(),
  url: z.string(),
  env: z.record(z.string(), z.string()),
});
const Project = z.object({
  name: z.string(),
  testMatch: z.string(),
  use: z.object({ defaultBrowserType: z.literal('webkit') }),
});
const LoadedConfig = z.object({
  use: z.object({ baseURL: z.string() }),
  projects: z.array(Project),
  webServer: z.array(WebServer).length(2),
});
type LoadedConfig = z.infer<typeof LoadedConfig>;

/** Loads the Playwright config as a fresh module, the way each Playwright process does. */
async function loadConfig(): Promise<LoadedConfig> {
  vi.resetModules();
  const loaded: unknown = (await import('./playwright.config')).default;
  return LoadedConfig.parse(loaded);
}

function listen(port: number): Promise<Server | null> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => {
      resolve(null);
    });
    server.listen(port, '127.0.0.1', () => {
      resolve(server);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

async function isFree(port: number): Promise<boolean> {
  const server = await listen(port);
  if (!server) return false;
  await close(server);
  return true;
}

/** The first worker's ports, which the runner's `baseURL` names; the config publishes the daemon's. */
function portsOf(config: LoadedConfig): { daemon: number; ui: number } {
  return {
    daemon: Number(process.env['E2E_DAEMON_PORT']),
    ui: Number(new URL(config.use.baseURL).port),
  };
}

/** Every spec file in this folder, by name without the suffix. */
function specFiles(): string[] {
  return readdirSync(import.meta.dirname)
    .filter((file) => file.endsWith('.spec.ts'))
    .map((file) => file.slice(0, -'.spec.ts'.length))
    .sort();
}

const held: Server[] = [];
beforeEach(() => {
  vi.stubEnv('E2E_FILE_GROUP', undefined);
  vi.stubEnv('E2E_DAEMON_PORT', undefined);
  vi.stubEnv('E2E_UI_PORT', undefined);
  for (const index of [1]) {
    vi.stubEnv(`E2E_DAEMON_PORT_${String(index)}`, undefined);
    vi.stubEnv(`E2E_UI_PORT_${String(index)}`, undefined);
  }
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(held.splice(0).map(close));
});

describe('the E2E Playwright config', () => {
  it('serves the daemon and the UI on free ports when the default ports are taken', async () => {
    // Another worktree's gate, or `pnpm dev`, may hold these already; either way they are not free.
    for (const port of [4318, 1420]) {
      const server = await listen(port);
      if (server) held.push(server);
    }
    const { daemon, ui } = portsOf(await loadConfig());
    expect(daemon).not.toBe(ui);
    expect(await isFree(daemon)).toBe(true);
    expect(await isFree(ui)).toBe(true);
  });

  it('gives each of the two workers its own UI server and ports, and starts no daemon', async () => {
    const { webServer } = await loadConfig();
    const ports = webServer.map((server) => new URL(server.url).port);
    expect(new Set(ports).size).toBe(2);
    expect(new Set(webServer.map((server) => server.env['TENDB_E2E_DAEMON_URL'])).size).toBe(2);
    for (const server of webServer) {
      expect(server.url).not.toContain('/health');
      expect(server.command).not.toContain('daemon.mjs');
      expect(server.command).toContain('vite preview');
    }
  });

  it('points every UI server at its own port and its worker daemon', async () => {
    const config = await loadConfig();
    const { daemon, ui } = portsOf(config);
    const [uiServer] = config.webServer;
    if (uiServer === undefined) throw new Error('No web servers');
    expect(config.use.baseURL).toBe(`http://localhost:${String(ui)}`);
    expect(uiServer.command).toContain(`--port ${String(ui)} --strictPort`);
    expect(uiServer.url).toBe(config.use.baseURL);
    expect(uiServer.env['TENDB_E2E_DAEMON_URL']).toBe(`http://127.0.0.1:${String(daemon)}`);
  });

  it('publishes the chosen ports, so the workers that load it again get the same ones', async () => {
    const first = portsOf(await loadConfig());
    expect(process.env['E2E_DAEMON_PORT']).toBe(String(first.daemon));
    expect(process.env['E2E_UI_PORT']).toBe(String(first.ui));
    expect(portsOf(await loadConfig())).toEqual(first);
  });

  it('takes fixed ports from E2E_DAEMON_PORT and E2E_UI_PORT for debugging', async () => {
    vi.stubEnv('E2E_DAEMON_PORT', '45318');
    vi.stubEnv('E2E_UI_PORT', '41420');
    expect(portsOf(await loadConfig())).toEqual({ daemon: 45318, ui: 41420 });
  });

  it('rejects a port override that is not a port', async () => {
    vi.stubEnv('E2E_UI_PORT', 'not-a-port');
    await expect(loadConfig()).rejects.toThrow('E2E_UI_PORT');
  });

  it('makes one WebKit project per spec file, and the two file groups split the files', async () => {
    const every = specFiles();
    const all = await loadConfig();
    expect(all.projects.map((project) => project.name)).toEqual(every);
    for (const project of all.projects) {
      expect(project.testMatch).toBe(`**/${project.name}.spec.ts`);
    }
    vi.stubEnv('E2E_FILE_GROUP', 'first');
    const first = (await loadConfig()).projects.map((project) => project.name);
    vi.stubEnv('E2E_FILE_GROUP', 'rest');
    const rest = (await loadConfig()).projects.map((project) => project.name);
    expect(first.length).toBeGreaterThan(0);
    expect(rest.length).toBeGreaterThan(0);
    expect(first.filter((name) => rest.includes(name))).toEqual([]);
    expect([...first, ...rest].sort()).toEqual(every);
  });

  it('rejects a file group that is not one', async () => {
    vi.stubEnv('E2E_FILE_GROUP', 'third');
    await expect(loadConfig()).rejects.toThrow('E2E_FILE_GROUP');
  });
});
