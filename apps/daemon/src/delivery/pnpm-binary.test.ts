import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SANDBOXED, tempDir, type TempDir } from '../../test/fixtures';
import { choosePnpm, readPnpmVersion, resolvePnpm } from './pnpm-binary';

let tmp: TempDir;
beforeEach(() => {
  tmp = tempDir('pnpm-binary-');
});
afterEach(() => {
  tmp.cleanup();
});

const dir = (...parts: string[]): string => {
  const path = join(tmp.path, ...parts);
  mkdirSync(path, { recursive: true });
  return path;
};
const script = (path: string, body = 'exit 0'): void => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
};
/** A program that is not a script: any compiled executable will do. */
const program = (path: string): void => {
  copyFileSync('/bin/ls', path);
  chmodSync(path, 0o755);
};

describe('reading the version of the pnpm a worktree install runs', () => {
  it('returns what the program prints, run with version switching off', async () => {
    const pnpm = join(dir('bin'), 'pnpm');
    script(
      pnpm,
      'test "$pnpm_config_manage_package_manager_versions" = false || exit 3\necho 12.9.1',
    );
    expect(await readPnpmVersion(pnpm, { PATH: '/usr/bin:/bin' })).toBe('12.9.1');
  });

  it.each([
    ['prints something else', 'echo not a version'],
    ['fails', 'exit 1'],
  ])('returns null when the program %s', async (_name, body) => {
    const pnpm = join(dir('bin'), 'pnpm');
    script(pnpm, body);
    expect(await readPnpmVersion(pnpm, { PATH: '/usr/bin:/bin' })).toBeNull();
  });
});

describe('resolving the pnpm a worktree install runs', () => {
  it('returns a real pnpm program outside the checkouts', async () => {
    const bin = dir('real');
    program(join(bin, 'pnpm'));
    const found = await resolvePnpm({ PATH: bin }, [dir('checkout')]);
    expect(found?.endsWith('/real/pnpm')).toBe(true);
  });

  it.each([
    [
      'a script',
      () => {
        script(join(dir('bin'), 'pnpm'));
      },
    ],
    [
      'a corepack shim',
      () => {
        program(join(dir('corepack', 'bin'), 'pnpm'));
      },
    ],
    [
      'a volta binary',
      () => {
        program(join(dir('.volta', 'bin'), 'pnpm'));
      },
    ],
    [
      'an fnm link',
      () => {
        program(join(dir('fnm', 'bin'), 'pnpm'));
      },
    ],
    [
      'a link to a multi-call binary',
      () => {
        symlinkSync('/bin/ls', join(dir('multi', 'bin'), 'pnpm'));
      },
    ],
    [
      'an asdf shim',
      () => {
        program(join(dir('asdf', 'shims'), 'pnpm'));
      },
    ],
  ])('refuses %s, and does not fall back to it', async (_name, plant) => {
    plant();
    const path = ['bin', 'corepack/bin', '.volta/bin', 'fnm/bin', 'asdf/shims', 'multi/bin']
      .map((part) => join(tmp.path, part))
      .join(':');
    expect(await resolvePnpm({ PATH: path }, [dir('checkout')])).toBeNull();
  });

  it('refuses a pnpm inside a checkout, also through a link', async () => {
    const checkout = dir('checkout');
    program(join(checkout, 'pnpm'));
    const linked = dir('linked');
    symlinkSync(join(checkout, 'pnpm'), join(linked, 'pnpm'));
    expect(await resolvePnpm({ PATH: `${checkout}:${linked}` }, [checkout])).toBeNull();
  });

  describe('a mise shim', () => {
    it('is asked, from the home directory, which program it stands for', async () => {
      const shims = dir('mise', 'shims');
      script(join(shims, 'pnpm'));
      const installs = dir('installs');
      program(join(installs, 'pnpm'));
      const tools = dir('tools');
      const cwdLog = join(tmp.path, 'cwd');
      script(join(tools, 'mise'), `pwd > '${cwdLog}'\necho '${join(installs, 'pnpm')}'`);
      const found = await resolvePnpm({ PATH: `${shims}:${tools}` }, [dir('checkout')]);
      expect(found?.endsWith('/installs/pnpm')).toBe(true);
      const asked = readFileSync(cwdLog, 'utf8').trim();
      // A sandboxed gate can't read the home directory, so `pwd` has nothing to say there.
      if (!SANDBOXED) expect(asked).toBe(realpathSync(homedir()));
    });

    it('is refused when the answer is a script, or lies in a checkout', async () => {
      const shims = dir('mise', 'shims');
      script(join(shims, 'pnpm'));
      const checkout = dir('checkout');
      program(join(checkout, 'pnpm'));
      const tools = dir('tools');
      script(join(tools, 'mise'), `echo '${join(checkout, 'pnpm')}'`);
      expect(await resolvePnpm({ PATH: `${shims}:${tools}` }, [checkout])).toBeNull();
      script(join(tools, 'mise'), `echo '${join(tools, 'mise')}'`);
      expect(await resolvePnpm({ PATH: `${shims}:${tools}` }, [checkout])).toBeNull();
    });
  });
});

describe('choosing the pnpm for a project that pins one', () => {
  it.each([
    [
      'keeps the pnpm found when it is of the pin major',
      '10.25.0',
      '10.30.1',
      ['10.25.0'],
      'default',
    ],
    [
      'takes the exact pin over a newer one of its major',
      '10.25.0',
      '12.1.0',
      ['10.30.0', '10.25.0'],
      '10.25.0',
    ],
    [
      'takes the newest of the major when the pin is not installed',
      '10.25.0',
      '12.1.0',
      ['10.9.0', '10.30.0', '12.1.0'],
      '10.30.0',
    ],
    ['tries the installed ones when none was found', '10.25.0', null, ['10.25.0'], '10.25.0'],
    [
      'reports a pin whose major is installed nowhere',
      '9.15.0',
      '12.1.0',
      ['10.25.0', '12.1.0'],
      'missing',
    ],
  ])('%s', (_name, pin, have, installed, expected) => {
    const choice = choosePnpm(pin, have, installed);
    expect(choice.kind === 'installed' ? choice.version : choice.kind).toBe(expected);
  });

  it('runs an installed pnpm of the pin major, found in mise own folder, over the one on PATH', async () => {
    const bin = dir('bin');
    program(join(bin, 'pnpm'));
    const mise = dir('mise');
    program(join(dir('mise', 'installs', 'pnpm', '10.25.0'), 'pnpm'));
    const env = { PATH: bin, MISE_DATA_DIR: mise };
    const found = await resolvePnpm(env, [dir('checkout')], '10.25.0');
    expect(found?.endsWith('/mise/installs/pnpm/10.25.0/pnpm')).toBe(true);
    expect((await resolvePnpm(env, [dir('checkout')], '9.1.0'))?.endsWith('/bin/pnpm')).toBe(true);
  });
});
