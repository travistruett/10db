import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DMG_NAME,
  HEAD_SHA,
  installedAppSandbox,
  type InstalledAppSandbox,
} from './installed-app-sandbox';

const STAMP = '20261029T101500Z';

let box: InstalledAppSandbox;
let stageDir: string;
let statusFile: string;
beforeEach(() => {
  box = installedAppSandbox();
  stageDir = join(mkdtempSync(join(box.root, 'stage-')), 'staged');
  statusFile = join(box.root, 'status.json');
});
afterEach(() => {
  box.remove();
});

const run = (args: readonly string[], env: Record<string, string> = {}) =>
  box.run('install-app.sh', ['--status-file', statusFile, ...args], {
    TENDB_INSTALL_STAMP: STAMP,
    TENDB_INSTALL_QUIT_POLL_SECONDS: '0',
    ...env,
  });
const stage = (env: Record<string, string> = {}, extra: readonly string[] = []) =>
  run(['--stage', stageDir, ...extra], env);
const apply = (env: Record<string, string> = {}) =>
  run(['--apply', stageDir, '--quit-first', '--relaunch'], {
    // The app is running when the script starts, and gone after it was asked to quit.
    STUB_RUNNING: '57868',
    STUB_RUNNING_UNTIL_CALL: '1',
    ...env,
  });
const status = (): Record<string, unknown> =>
  JSON.parse(readFileSync(statusFile, 'utf8')) as Record<string, unknown>;
const app = () => join(box.applications, '10db.app');
const opened = () => box.calls().filter((call) => call.startsWith('open '));
const kills = () => box.calls().filter((call) => call.startsWith('kill '));
const osascripts = () => box.calls().filter((call) => call.startsWith('osascript '));
const gh = () => box.calls().filter((call) => call.startsWith('gh '));

describe('install-app.sh --stage', () => {
  it('fetches and verifies the build while 10db runs, and touches nothing installed', () => {
    const result = stage({ STUB_RUNNING: '57868' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(readFileSync(join(stageDir, DMG_NAME), 'utf8')).toBe('disk image bytes');
    expect(readFileSync(join(stageDir, 'commit'), 'utf8').trim()).toBe(HEAD_SHA);
    expect(status()).toMatchObject({ ok: true, mode: 'stage', commit: HEAD_SHA });
    expect(box.marker(app())).toBe('old build');
    expect(box.list(box.previousDir)).toEqual([]);
    expect(
      box
        .calls()
        .filter((call) => /^(sqlite3|hdiutil|ditto|xattr|lsregister|kill|open) /.test(call)),
    ).toEqual([]);
  });

  it('stages only a commit whose CI finished green, and nothing when none has', () => {
    const OLD = 'f'.repeat(40);
    // The head has a finished build but red CI; the commit before it is green.
    const result = stage({
      STUB_COMMITS: `${HEAD_SHA} ${OLD}`,
      STUB_CI_GREEN: OLD,
      STUB_RUNS: `201@${OLD}`,
    });
    expect(result.status).toBe(0);
    expect(readFileSync(join(stageDir, 'commit'), 'utf8').trim()).toBe(OLD);

    const none = run(['--stage', join(box.root, 'other'), '--running', OLD], {
      STUB_COMMITS: `${HEAD_SHA} ${OLD}`,
      STUB_CI_GREEN: '',
    });
    expect(none.status).toBe(0);
    expect(existsSync(join(box.root, 'other', 'commit'))).toBe(false);

    // The running commit is newer than the newest green one: nothing to fetch or build.
    const ahead = run(['--stage', join(box.root, 'ahead'), '--running', HEAD_SHA], {
      STUB_COMMITS: `${HEAD_SHA} ${OLD}`,
      STUB_CI_GREEN: OLD,
    });
    expect(ahead.status).toBe(0);
    expect(existsSync(join(box.root, 'ahead', 'commit'))).toBe(false);
    expect(box.calls().filter((call) => call.startsWith('gh workflow run'))).toEqual([]);

    // The green commit has no live build, so a build of the ref's head is waited for: it is of a
    // commit with red CI, and is not staged.
    const dispatched = run(['--stage', join(box.root, 'waited'), '--running', 'e'.repeat(40)], {
      STUB_COMMITS: `${HEAD_SHA} ${OLD}`,
      STUB_CI_GREEN: OLD,
      STUB_SUCCESS_RUN: '',
    });
    expect(dispatched.status).toBe(0);
    expect(existsSync(join(box.root, 'waited', 'commit'))).toBe(false);
  });

  it('once the app is signed, takes only a build the same Apple team signed', () => {
    mkdirSync(join(app(), 'Contents', '_CodeSignature'));
    const signed = { STUB_APP_TEAM: 'M2N974MWZX', STUB_ARTIFACTS: 'signed-dmg unsigned-dmg' };
    const staged = () => existsSync(join(stageDir, 'commit'));

    // Signed by somebody else, and a run that holds only main's unsigned build.
    expect(stage({ ...signed, STUB_DMG_TEAM: 'EVILTEAM99' }).status).toBe(1);
    expect(status()).toMatchObject({ ok: false, step: 'verify-signature' });
    expect(stage({ ...signed, STUB_ARTIFACTS: 'unsigned-dmg' }).status).toBe(1);
    expect(status()).toMatchObject({ ok: false, step: 'verify-signature' });
    // An installed app whose signature names no team can't say whose builds to take.
    expect(stage({ ...signed, STUB_APP_TEAM: '', STUB_DMG_TEAM: 'M2N974MWZX' }).status).toBe(1);
    expect(status()).toMatchObject({ ok: false, step: 'verify-signature' });
    expect(staged()).toBe(false);

    const own = stage({ ...signed, STUB_DMG_TEAM: 'M2N974MWZX' });
    expect(own.stderr).toBe('');
    expect(staged()).toBe(true);
    expect(
      gh()
        .filter((call) => call.startsWith('gh run download'))
        .at(-1),
    ).toContain('--name signed-dmg');

    // The staged build is checked again before 10db is asked to quit.
    expect(apply({ ...signed, STUB_DMG_TEAM: 'EVILTEAM99' }).status).toBe(1);
    expect(status()).toMatchObject({ ok: false, step: 'verify-signature' });
    expect(osascripts()).toEqual([]);
    expect(box.marker(app())).toBe('old build');
  });

  it('for an app installed from a release, stages the latest release and never a build of main', () => {
    const release = 'c'.repeat(40);
    const own = { STUB_RELEASE_SHA: release, GH_REPO: 'o/r', STUB_APP_TEAM: 'M2N974MWZX' };
    const following = ['--running', 'e'.repeat(40), '--release'];
    // An app that is not signed has nothing to hold a public download against.
    expect(stage({ ...own, STUB_DMG_TEAM: 'M2N974MWZX' }, following).status).toBe(1);
    expect(status()).toMatchObject({ ok: false, step: 'verify-signature' });
    mkdirSync(join(app(), 'Contents', '_CodeSignature'));
    for (const team of ['EVILTEAM99', '']) {
      expect(stage({ ...own, STUB_DMG_TEAM: team }, following).status).toBe(1);
      expect(status()).toMatchObject({ ok: false, step: 'verify-signature' });
    }
    expect(existsSync(join(stageDir, 'commit'))).toBe(false);

    const result = stage({ ...own, STUB_DMG_TEAM: 'M2N974MWZX' }, following);
    expect(result.stderr).toBe('');
    expect(readFileSync(join(stageDir, 'commit'), 'utf8').trim()).toBe(release);
    // Somebody who downloaded 10db may have no gh.
    expect(gh()).toEqual([]);

    // A look GitHub did not answer is told apart from a release that failed: 10db looks again.
    expect(stage({ ...own, GH_REPO: 'o/none' }, following).status).toBe(1);
    expect(status()).toMatchObject({ ok: false, step: 'find-release' });

    const again = run(['--stage', join(box.root, 'other'), '--running', release, '--release'], own);
    expect(again.status).toBe(0);
    expect(status()).toMatchObject({ ok: true, step: 'current' });
  });

  it.each([
    {
      name: 'GitHub cannot be reached',
      env: { STUB_GH_OFFLINE: '1' },
      step: 'find-commit',
      message: 'could not ask GitHub',
    },
    {
      name: 'the build failed',
      env: { STUB_SUCCESS_RUN: '', STUB_RUN_CONCLUSION: 'failure' },
      step: 'wait-for-build',
      message: 'ended in failure',
    },
    {
      name: 'the DMG does not match its checksum',
      env: {},
      step: 'verify-checksum',
      message: 'checksum mismatch',
      before: () => {
        box.corruptChecksum();
      },
    },
  ])('reports the step that failed when $name', ({ env, step, message, before }) => {
    before?.();
    const result = stage(env);
    expect(result.status).toBe(1);
    expect(status()).toMatchObject({ ok: false, mode: 'stage', step });
    expect(String(status()['message'])).toContain(message);
    expect(existsSync(join(stageDir, DMG_NAME))).toBe(false);
    expect(box.marker(app())).toBe('old build');
  });
});

describe('install-app.sh --apply', () => {
  beforeEach(() => {
    expect(stage().status).toBe(0);
  });

  it('leaves the app whole and starts it again when macOS refuses to let it be replaced', () => {
    expect(stage().status).toBe(0);
    const result = apply({ STUB_MV_APP_REFUSED: '1' });
    expect(result.status).toBe(1);
    expect(status()).toMatchObject({ ok: false, mode: 'apply', step: 'replace-app' });
    expect(String(status()['message'])).toContain('App Management');
    expect(result.stderr).not.toContain('could not put the previous app back');
    expect(box.marker(app())).toBe('old build');
    expect(box.list(box.previousDir)).toEqual([]);
    expect(opened()).toHaveLength(1);
  });

  it('quits the app, installs the staged build without asking GitHub, and starts it again', () => {
    const before = gh().length;
    const result = apply();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(gh()).toHaveLength(before);
    // Asked as ⌘Q asks, through the app's own quit; nothing is signalled.
    expect(osascripts()).toHaveLength(1);
    expect(osascripts()[0]).toContain('app.10db.desktop');
    expect(osascripts()[0]).toContain('quit');
    expect(kills()).toEqual([]);
    expect(box.marker(app())).toBe('new build');
    expect(box.list(box.previousDir)).toEqual([`10db-${STAMP}.zip`]);
    expect(box.zipMarker(`10db-${STAMP}.zip`)).toBe('old build');
    expect(opened()).toEqual([`open ${app()}`]);
    expect(status()).toMatchObject({ ok: true, mode: 'apply', commit: HEAD_SHA });
  });

  it('neither waits for nor signals a shell that only names the app, even when the quit is refused', () => {
    const result = apply({
      STUB_RUNNING: '4242',
      STUB_RUNNING_UNTIL_CALL: '999',
      STUB_RUNNING_EXECUTABLE: '/bin/bash',
      STUB_RUNNING_COMMAND:
        '/bin/bash -c # watching /Applications/10db.app/Contents/MacOS/tendb-desktop\nwhile :; do\n  sleep 1\ndone',
      STUB_OSASCRIPT_FAILS: '1',
      TENDB_INSTALL_QUIT_SECONDS: '2',
    });
    expect(result.status).toBe(0);
    expect(status()).toMatchObject({ ok: true, mode: 'apply' });
    expect(osascripts()).toEqual([]);
    expect(kills()).toEqual([]);
    expect(box.marker(app())).toBe('new build');
  });

  it('waits for a process that is on its way out, and then installs', () => {
    // Still listed and alive for three looks after the quit, with no executable to tell it by.
    const leaving = box.startObserver('while :; do sleep 0.05; done');
    const result = apply({
      STUB_RUNNING: String(leaving.pid),
      STUB_RUNNING_UNTIL_CALL: '4',
      STUB_LSOF_SILENT_AFTER_QUIT: '1',
    });
    expect(result.stderr).toBe('');
    expect(status()).toMatchObject({ ok: true, mode: 'apply', commit: HEAD_SHA });
    expect(box.marker(app())).toBe('new build');
    expect(opened()).toEqual([`open ${app()}`]);
  });

  it('installs nothing over a process it can never tell', () => {
    const unknown = box.startObserver('while :; do sleep 0.05; done');
    const result = apply({
      STUB_RUNNING: String(unknown.pid),
      STUB_RUNNING_UNTIL_CALL: '999',
      STUB_LSOF_SILENT_AFTER_QUIT: '1',
      TENDB_INSTALL_QUIT_SECONDS: '2',
    });
    expect(result.status).toBe(1);
    expect(status()).toMatchObject({ ok: false, mode: 'apply', step: 'quit' });
    expect(box.marker(app())).toBe('old build');
  });

  it('sees the app that started it, and installs nothing over it', () => {
    const result = apply({
      STUB_APP_IS_ANCESTOR: '1',
      STUB_RUNNING_UNTIL_CALL: '999',
      TENDB_INSTALL_QUIT_SECONDS: '2',
    });
    expect(result.status).toBe(1);
    expect(status()).toMatchObject({ ok: false, mode: 'apply', step: 'quit' });
    expect(box.marker(app())).toBe('old build');
  });

  it('puts the old app back and starts it again when the install fails after the quit', () => {
    const result = apply({ STUB_DITTO_FAILS: '1' });
    expect(result.status).toBe(1);
    expect(status()).toMatchObject({ ok: false, mode: 'apply', step: 'install' });
    expect(box.marker(app())).toBe('old build');
    expect(opened()).toEqual([`open ${app()}`]);
  });

  it('names the backup as the step when the database cannot be backed up, and starts the old app', () => {
    const result = apply({ STUB_SQLITE_FAILS: '1' });
    expect(result.status).toBe(1);
    expect(status()).toMatchObject({ ok: false, step: 'backup-database' });
    expect(box.marker(app())).toBe('old build');
    expect(opened()).toEqual([`open ${app()}`]);
  });
});
