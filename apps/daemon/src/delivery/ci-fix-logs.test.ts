import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { carryCiLogs, CI_LOGS_IN_COPY, CiLogsPathTakenError, stageCiLogs } from './ci-fix-logs';

describe('carryCiLogs', () => {
  let root: string;
  let staged: string;
  let copy: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ci-fix-logs-'));
    staged = join(root, 'staged');
    copy = join(root, 'copy');
    mkdirSync(copy);
    stageCiLogs(staged, [{ name: 'gate-test-1.log', text: 'FAIL something\n' }]);
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('never writes through a symlink the branch put at the logs folder', () => {
    const outside = join(root, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(copy, CI_LOGS_IN_COPY));
    expect(() => carryCiLogs(staged, copy)).toThrow(CiLogsPathTakenError);
    expect(readdirSync(outside)).toEqual([]);
  });
});
