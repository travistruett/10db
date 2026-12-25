import { describe, expect, it } from 'vitest';
import { factoryViteCommand } from './factory-vite';

describe('factoryViteCommand', () => {
  it('runs Vite with CORS off, so no other localhost page can read the daemon token it serves', () => {
    expect(factoryViteCommand('/data')).toEqual({
      file: 'pnpm',
      args: ['exec', 'vite', '--no-cors'],
      env: { TENDB_FACTORY_DATA_DIR: '/data', VITE_DAEMON_FACTORY: '1' },
    });
  });
});
