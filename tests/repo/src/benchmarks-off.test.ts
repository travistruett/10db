import { globSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readRepoFile, repoRoot } from './workspace';

// Only the installed app's daemon may call Artificial Analysis: its free quota is shared by the
// builder's key, and a throwaway daemon with no prior sync would spend it. A script may default a
// switch to off (`${TENDB_SLACK:-off}`) so the builder can turn it on for one run.
describe('daemons that are not the installed app', () => {
  const off = (variable: string) => new RegExp(`${variable}(\\s*[:=]\\s*['"]?|:-)off\\b`);
  const DAEMONS = [
    ['the e2e daemons', 'apps/desktop/e2e/daemon-env.ts'],
    ['pnpm dev', 'scripts/dev.sh'],
    ['the live acceptance daemon', 'apps/daemon/scripts/live-acceptance.ts'],
  ];

  // The judge sends task text and diffs to OpenRouter on the builder's key and spends it. Slack's reply
  // watch and sender message real people on the builder's bot token.
  describe.each([
    ['TENDB_BENCHMARKS', 'the benchmark sync'],
    ['TENDB_JUDGE', 'the judge'],
    ['TENDB_SLACK', 'Slack'],
  ])('%s', (variable, what) => {
    it.each(DAEMONS)(`%s turns ${what} off`, (_name, path) => {
      expect(readRepoFile(path)).toMatch(off(variable));
    });
  });

  // The catalogue is one keyless GET a day, so `pnpm dev` keeps it on and sees real data.
  const CATALOGUE_OFF = /TENDB_CATALOGUE\s*[:=]\s*['"]?off\b/;
  // With the fetch off a daemon still needs a catalogue to build model profiles from, so it names a file.
  const CATALOGUE_SNAPSHOT = /TENDB_CATALOGUE_SNAPSHOT\s*[:=]/;

  it.each([
    ['the e2e daemons', 'apps/desktop/e2e/daemon-env.ts'],
    ['the live acceptance daemon', 'apps/daemon/scripts/live-acceptance.ts'],
  ])('%s turns the catalogue fetch off and names a snapshot file', (_name, path) => {
    expect(readRepoFile(path)).toMatch(CATALOGUE_OFF);
    expect(readRepoFile(path)).toMatch(CATALOGUE_SNAPSHOT);
  });

  it('pnpm dev leaves the catalogue fetch on', () => {
    expect(readRepoFile('scripts/dev.sh')).not.toMatch(CATALOGUE_OFF);
  });

  // A test that spawns the daemon's entry builds its own environment, so it inherits nothing.
  const SPAWNS_DAEMON = /spawn\(process\.execPath, \[[^\]]*(?:src\/main\.ts|daemon\.mjs)/;
  const spawners = globSync(['apps/daemon/src/**/*.test.ts', 'apps/daemon/test/**/*.test.ts'], {
    cwd: repoRoot,
  }).filter((path) => SPAWNS_DAEMON.test(readRepoFile(path)));

  it('every daemon test that spawns the entry turns the catalogue fetch off and names a snapshot file', () => {
    expect(spawners.length).toBeGreaterThanOrEqual(4);
    expect(
      spawners.filter(
        (path) =>
          !CATALOGUE_OFF.test(readRepoFile(path)) || !CATALOGUE_SNAPSHOT.test(readRepoFile(path)),
      ),
    ).toEqual([]);
  });

  it('every daemon test that spawns the entry turns Slack off', () => {
    expect(spawners.length).toBeGreaterThanOrEqual(4);
    expect(spawners.filter((path) => !off('TENDB_SLACK').test(readRepoFile(path)))).toEqual([]);
  });

  // The builder's real secrets live under Keychain service `10db`. Only the installed app picks it, in one
  // place, and no script or test reads or writes it by name.
  it('only keychain-service.ts picks the release Keychain service, and nothing names it in a command', () => {
    const code = globSync(
      [
        'apps/daemon/src/**/*.{ts,mjs}',
        'apps/daemon/test/**/*.{ts,mjs}',
        'apps/daemon/scripts/**/*.{ts,mjs}',
        'scripts/**/*.{ts,mjs,sh}',
      ],
      { cwd: repoRoot },
    );
    expect(code.length).toBeGreaterThan(100);
    expect(code.filter((path) => readRepoFile(path).includes('KeychainService.Release'))).toEqual([
      'apps/daemon/src/environment/keychain-service.ts',
    ]);
    const RELEASE_BY_NAME = /generic-password -s '?10db(?![\w-])/;
    expect(code.filter((path) => RELEASE_BY_NAME.test(readRepoFile(path)))).toEqual([]);
  });
});
