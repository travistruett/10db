import {
  CopyId,
  CopyName,
  CopyProfile,
  profileSignInCommand,
  profileStartCommand,
} from '@10db/contracts';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
    // The project's own env carries a stale place and an empty copy id.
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

const PILOT = CopyProfile.parse({
  compose: {
    files: ['amps/frontend/e2e/compose.copy.yml'],
    envFile: '.env.example',
    web: { service: 'proxy', port: 80 },
    health: ['/health'],
  },
  prepare: { name: 'Prepare', command: "echo 'a;b' # not a comment to 10db" },
  signIn: { name: 'Sign in', service: 'backend', command: "python manage.py dev_login 'x y'" },
  teardown: { name: 'Teardown', command: 'make copy-teardown' },
});

/** Runs `command` through `sh` with a stub `docker` first on PATH that prints its argv, one per line. */
function runWithStubDocker(command: string, env: Record<string, string>) {
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'docker'),
    '#!/bin/sh\nfor a in "$@"; do printf "docker:%s\\n" "$a"; done\n',
  );
  chmodSync(join(bin, 'docker'), 0o755);
  return spawnSync('sh', ['-c', command], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: `${bin}:/usr/bin:/bin`, ...env },
  });
}

describe('the compose commands 10db builds from a copy profile', () => {
  const copyId = CopyId.parse('0123456789ab');
  const named = withRunTarget({}, { appPort: 4100, copyId }, () =>
    CopyName.parse('ampsio-10db-x-0123'),
  );

  it('start prepares, then brings the stack up under the copy name', () => {
    const run = runWithStubDocker(profileStartCommand(PILOT), named);
    expect(run.status).toBe(0);
    expect(run.stdout.split('\n').filter((line) => line !== '')).toEqual([
      'a;b',
      'docker:compose',
      'docker:-p',
      'docker:ampsio-10db-x-0123',
      'docker:--project-directory',
      `docker:${dir}`,
      'docker:--env-file',
      'docker:.env.example',
      'docker:-f',
      'docker:amps/frontend/e2e/compose.copy.yml',
      'docker:up',
      'docker:-d',
      'docker:--remove-orphans',
    ]);
  });

  it('start refuses outside a copy, before anything runs', () => {
    const run = runWithStubDocker(profileStartCommand(PILOT), withRunTarget({}, {}, noCopyName));
    expect(run.status).not.toBe(0);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('this runs only in a copy');
  });

  it('sign-in runs its command inside the named service with the place variables', () => {
    const command = profileSignInCommand(PILOT);
    expect(command).not.toBeNull();
    const run = runWithStubDocker(command ?? '', named);
    expect(run.status).toBe(0);
    expect(run.stdout.split('\n').filter((line) => line !== '')).toEqual([
      'docker:compose',
      'docker:-p',
      'docker:ampsio-10db-x-0123',
      'docker:--project-directory',
      `docker:${dir}`,
      'docker:--env-file',
      'docker:.env.example',
      'docker:-f',
      'docker:amps/frontend/e2e/compose.copy.yml',
      'docker:exec',
      'docker:-T',
      ...['TENDB_APP_URL', 'TENDB_COPY_ID', 'TENDB_COPY_NAME', 'TENDB_PLACE', 'PORT'].flatMap(
        (name) => ['docker:-e', `docker:${name}`],
      ),
      'docker:backend',
      'docker:sh',
      'docker:-c',
      "docker:python manage.py dev_login 'x y'",
    ]);
  });

  it('names no compose project outside a copy, even when the project env sets one', () => {
    const env = withRunTarget({ TENDB_COMPOSE_PROJECT: 'amps' }, {}, noCopyName);
    expect(env['TENDB_COMPOSE_PROJECT']).toBeUndefined();
    expect(withRunTarget({}, { copyId }, noCopyName)['TENDB_COMPOSE_PROJECT']).toBe(
      '10db-0123456789ab',
    );
  });
});
