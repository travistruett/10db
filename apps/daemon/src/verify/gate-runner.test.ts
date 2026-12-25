import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { silentLogger } from '../log';
import { createGateRunner } from './gate-runner';

let dir: TempDir;

afterEach(() => {
  dir.cleanup();
});

describe('a gate’s output', () => {
  it('keeps a character split between two chunks whole, on both pipes', async () => {
    dir = tempDir('gate-output');
    const gate = createGateRunner({ sandbox: null, logger: silentLogger });
    // The two halves of each é are written apart, so the daemon reads them as two chunks.
    const halves = (to: string): string => `printf '\\303'${to}; sleep 0.3; printf '\\251\\n'${to}`;
    const result = await gate.run({
      project: { repoPath: dir.path, sandboxLoopback: true },
      command: `${halves('')}; ${halves(' >&2')}`,
      logPath: join(dir.path, 'gate.log'),
      timeoutMs: 20_000,
      env: { PATH: process.env['PATH'] ?? '' },
      rules: [],
      checkouts: [],
    });
    expect(result.tail).toBe('é\né\n');
    expect(readFileSync(result.logPath, 'utf8')).toBe('é\né\n');
  });
});
