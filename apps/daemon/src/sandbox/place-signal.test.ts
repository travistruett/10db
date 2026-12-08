import { CopyId } from '@10db/contracts';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noCopyName, withRunTarget } from './command-env';

let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'place-signal-')));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A Makefile, a `set -u` script and a plain script that each report the place they see. */
function consumers(env: Record<string, string>): Record<string, string> {
  writeFileSync(
    join(dir, 'Makefile'),
    [
      'ifneq ($(origin TENDB_COPY_ID),undefined)',
      'ORIGIN_SAYS := copy',
      'else',
      'ORIGIN_SAYS := folder',
      'endif',
      'say:',
      '\t@echo $(ORIGIN_SAYS)',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'unset.sh'),
    'set -u\nif [ -n "${TENDB_COPY_ID+1}" ]; then echo copy; else echo folder; fi\n',
  );
  writeFileSync(join(dir, 'place.sh'), 'set -u\necho "${TENDB_PLACE}"\n');
  const run = (...command: string[]): string =>
    execFileSync(
      'env',
      [
        '-i',
        ...Object.entries(env).map(([name, value]) => `${name}=${value}`),
        `PATH=${process.env['PATH'] ?? ''}`,
        ...command,
      ],
      { cwd: dir, encoding: 'utf8' },
    ).trim();
  return {
    makefile: run('make', '-s', 'say'),
    unset: run('sh', 'unset.sh'),
    place: run('sh', 'place.sh'),
  };
}

describe('the place a project command is told', () => {
  it('has a Makefile, a set -u script and a TENDB_PLACE reader agree, in the folder and in a copy', () => {
    const copyId = CopyId.parse('0123456789ab');
    // The project's own env carries a stale place and an empty copy id, as the 12-08 outage did.
    const stale = { TENDB_PLACE: 'copy', TENDB_COPY_ID: '' };
    const inFolder = withRunTarget(stale, { appPort: 4100 }, noCopyName);
    const inCopy = withRunTarget(stale, { appPort: 4100, copyId }, noCopyName);
    expect
      .soft(consumers(inFolder), 'folder')
      .toEqual({ makefile: 'folder', unset: 'folder', place: 'folder' });
    expect
      .soft(consumers(inCopy), 'copy')
      .toEqual({ makefile: 'copy', unset: 'copy', place: 'copy' });
  });
});
