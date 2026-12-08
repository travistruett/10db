import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { repoRoot } from './workspace';

const open: Server[] = [];

function listen(port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(port, host, () => {
      open.push(server);
      const address = server.address();
      resolve(address === null || typeof address === 'string' ? 0 : address.port);
    });
  });
}

const close = (server: Server): Promise<unknown> => new Promise((resolve) => server.close(resolve));

afterEach(async () => {
  await Promise.all(open.splice(0).map(close));
});

// `pnpm dev` and the dev window ask this script for their ports, so a second worktree gets its own.
describe('scripts/dev-ports.mjs', () => {
  it('keeps a free preferred port and replaces one another server holds', async () => {
    // Vite listens on `localhost`, which can be ::1 alone.
    const held = await listen(0, '::1');
    const free = await listen(0, '127.0.0.1');
    const released = open.pop();
    if (released) await close(released);

    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        join(repoRoot, 'scripts/dev-ports.mjs'),
        `TENDB_UI_PORT:${String(held)}`,
        `TENDB_PORT:${String(free)}`,
      ],
      { env: {} },
    );

    const picked = new Map(
      stdout
        .trim()
        .split('\n')
        .map((line) => {
          const [name = '', port = ''] = line.split('=');
          return [name, Number(port)];
        }),
    );
    expect(picked.get('TENDB_PORT')).toBe(free);
    expect(picked.get('TENDB_UI_PORT')).toBeGreaterThan(0);
    expect(picked.get('TENDB_UI_PORT')).not.toBe(held);
  });
});
