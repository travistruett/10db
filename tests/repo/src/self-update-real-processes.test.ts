import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installedAppSandbox, type InstalledAppSandbox } from './installed-app-sandbox';

// The tests that use macOS's own pgrep, lsof and kill, with fixture programs standing at the paths
// of an app's executables. Linux's pgrep reads -a as "list in full", and a lane's sandbox cannot
// read the process list at all (pgrep exits 3), so they run on a Mac outside a sandbox: the desktop
// job in CI runs this file. installed-app-sandbox.ts narrows the real tools to this test's own
// processes, so they never reach a 10db running on the Mac.
const canListProcesses =
  process.platform === 'darwin' &&
  spawnSync('/usr/bin/pgrep', ['-a', '-f', '^no such process anywhere$']).status === 1;

/** The pids a message lists after `marker` as `process 12 34`, sorted. */
function listedPids(text: string, marker: string): number[] {
  const listed = new RegExp(`${marker} ([0-9 ]+)\\)`).exec(text);
  expect(listed).not.toBeNull();
  return (listed?.[1] ?? '')
    .trim()
    .split(' ')
    .map(Number)
    .sort((a, b) => a - b);
}

/**
 * A shell that watches an app: its arguments name the app's window over several lines, as a command
 * that follows a build's progress does, and no executable of an app is behind it.
 */
const observerScript = (root: string): string =>
  [
    `# watching ${join(root, 'running', '10db.app', 'Contents', 'MacOS', 'tendb-desktop')}`,
    'while :; do',
    '  sleep 0.05',
    'done',
  ].join('\n');

describe.skipIf(!canListProcesses)('the update run by the app it replaces', () => {
  const STAMP = '20261029T101500Z';
  let box: InstalledAppSandbox;
  let stageDir: string;
  let statusFile: string;

  beforeEach(() => {
    box = installedAppSandbox();
    stageDir = join(mkdtempSync(join(box.root, 'stage-')), 'staged');
    statusFile = join(box.root, 'status.json');
    const staged = box.run('install-app.sh', ['--status-file', statusFile, '--stage', stageDir]);
    expect(staged.status).toBe(0);
    rmSync(statusFile);
  });
  afterEach(() => {
    box.remove();
  });

  const app = () => join(box.applications, '10db.app');
  const status = (): Record<string, unknown> =>
    JSON.parse(readFileSync(statusFile, 'utf8')) as Record<string, unknown>;
  const update = (daemonGivesPids: boolean, env: Record<string, string>) =>
    box.runUnderApp(
      'install-app.sh',
      ['--status-file', statusFile, '--apply', stageDir, '--quit-first', '--relaunch'],
      {
        windowUntil: statusFile,
        daemonGivesPids,
        env: {
          TENDB_INSTALL_STAMP: STAMP,
          TENDB_INSTALL_QUIT_POLL_SECONDS: '0.05',
          ...env,
        },
      },
    );
  const kills = () => box.calls().filter((call) => call.startsWith('kill '));

  it('signals only the window when the quit request is refused, then installs, and leaves an observer alone', () => {
    const observer = box.startObserver(observerScript(box.root));
    update(true, { STUB_OSASCRIPT_FAILS: '1', TENDB_INSTALL_QUIT_SECONDS: '100' });
    expect(status()).toMatchObject({ ok: true, mode: 'apply' });
    expect(box.marker(app())).toBe('new build');
    // The request came first and was refused; the one signal went to the window, not the daemon or
    // the observer, whose command line names the window too.
    expect(box.calls().filter((call) => call.startsWith('osascript '))).toHaveLength(1);
    expect(kills()).toEqual([`kill -TERM ${String(box.pidOf('window'))}`]);
    expect(observer.alive()).toBe(true);
  }, 30_000);

  it('finds the window and the daemon by their executables, though they are its ancestors, and installs nothing over them', () => {
    // A quit request that is taken but does nothing, and no pids to fall back on: the incident.
    const observer = box.startObserver(observerScript(box.root));
    update(false, { TENDB_INSTALL_QUIT_SECONDS: '3' });
    expect(status()).toMatchObject({ ok: false, mode: 'apply', step: 'quit' });
    const message = String(status()['message']);
    expect(message).toContain('10db could not be quit');
    // Only the two real processes are named: not the observer, not a word of its command.
    expect(listedPids(message, 'still running: process')).toEqual(
      [box.pidOf('window'), box.pidOf('daemon')].sort((a, b) => a - b),
    );
    expect(message).not.toContain('while');
    expect(kills()).toEqual([]);
    expect(observer.alive()).toBe(true);
    expect(box.marker(app())).toBe('old build');
  }, 30_000);
});

describe.skipIf(!canListProcesses)('rollback-app.sh against processes that hold the app', () => {
  const NOW = '20261029T120000Z';
  const ZIP = '10db-20261029T034600Z.zip';
  let box: InstalledAppSandbox;

  beforeEach(() => {
    box = installedAppSandbox();
    box.writeZip(ZIP, '10db.app', 'previous build');
  });
  afterEach(() => {
    box.remove();
  });

  const rollback = () =>
    box.run('rollback-app.sh', [], { TENDB_INSTALL_STAMP: NOW, STUB_REAL_APP_ROOT: box.root });
  const app = () => join(box.applications, '10db.app');

  it('refuses while a daemon in a folder with spaces or a duplicate copy runs, naming only them', () => {
    const daemon = box.startApp(join(box.root, 'Some Place', '10db.app'), 'tendb-node', [
      'daemon.mjs',
    ]);
    const duplicate = box.startApp(join(box.root, 'spare', '10db.app.old'), 'tendb-desktop');
    const observer = box.startObserver(observerScript(box.root));
    const result = rollback();
    expect(result.status).toBe(1);
    expect(listedPids(result.stderr, '10db is running \\(process')).toEqual(
      [daemon.pid, duplicate.pid].sort((a, b) => a - b),
    );
    expect(result.stderr).not.toContain('while');
    expect(observer.alive()).toBe(true);
    expect(box.marker(app())).toBe('old build');
    expect(box.list(box.previousDir)).toEqual([ZIP]);
  });

  it('is not held back by the builder bridge alone', () => {
    const bundle = join(box.root, 'builder', '10db.app');
    box.startApp(bundle, 'tendb-node', [
      join(bundle, 'Contents', 'Resources', 'daemon', 'builder-mcp.mjs'),
    ]);
    const result = rollback();
    expect(result.status).toBe(0);
    expect(box.marker(app())).toBe('previous build');
  });
});
