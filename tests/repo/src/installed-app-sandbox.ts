import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureExecutable } from './app-fixture-executable';
import { repoRoot } from './workspace';

export const HEAD_SHA = '0123456789abcdef0123456789abcdef01234567';
export const DMG_NAME = '10db.dmg';

/** Counts calls to a stub in `$STUB_STATE/<name>` and leaves the count in `$n`. */
const count = (name: string): string =>
  `n=$(( $(cat "$STUB_STATE/${name}" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$STUB_STATE/${name}"`;

/**
 * BSD pgrep leaves out the caller and its ancestors unless given -a, so a script started by the
 * app cannot see it without that flag. The stub answers "no match" there (STUB_APP_IS_ANCESTOR).
 */
const MISSES_ANCESTOR = [
  'if [ -n "${STUB_APP_IS_ANCESTOR:-}" ]; then',
  '  ancestors=""; for arg in "$@"; do case "$arg" in -*a*) ancestors=1 ;; esac; done',
  '  [ -n "$ancestors" ] || exit 1',
  'fi',
];

/**
 * Stand-ins for the tools install-app.sh and rollback-app.sh drive. They are child processes this
 * repo doesn't own and that reach GitHub, the disk images subsystem, Launch Services or a real
 * running 10db, so every one is replaced; each logs its arguments to `$STUB_LOG` as one line. The
 * stand-in ditto and unzip keep a "zip" as a tar file, which every CI image can read. The
 * *_INTERRUPTS switches send SIGINT to the script that ran the stub, as a Ctrl-C would.
 */
const STUBS: Record<string, readonly string[]> = {
  gh: [
    'if [ -n "${STUB_GH_OFFLINE:-}" ]; then echo "error connecting to api.github.com" >&2; exit 1; fi',
    'case "$*" in',
    // The commits whose ci.yml push run finished green: STUB_CI_GREEN, else every commit the stub lists.
    "  'api repos/{owner}/{repo}/actions/workflows/ci.yml/runs'*)",
    '    for sha in ${STUB_CI_GREEN-${STUB_COMMITS:-$STUB_HEAD_SHA}}; do echo "$sha"; done ;;',
    "  'api repos/{owner}/{repo}/commits/'*)",
    '    [ -n "$STUB_HEAD_SHA" ] || { echo "gh: No commit found for SHA: x (HTTP 422)" >&2; exit 1; }',
    '    echo "$STUB_HEAD_SHA" ;;',
    // The ref's newest commits, newest first, one per line.
    '  \'api repos/{owner}/{repo}/commits?\'*) for sha in ${STUB_COMMITS:-$STUB_HEAD_SHA}; do echo "$sha"; done ;;',
    "  'api repos/{owner}/{repo}/actions/runs/'*/artifacts*)",
    '    id="${2#repos/\\{owner\\}/\\{repo\\}/actions/runs/}"; id="${id%%/*}"',
    '    case " ${STUB_EXPIRED_RUNS:-} " in *" $id "*) ;; *)',
    // The names of the run's live DMGs: STUB_ARTIFACTS, or main's unsigned one.
    '      [ "${STUB_ARTIFACT_LIVE:-1}" = 0 ] || for name in ${STUB_ARTIFACTS:-unsigned-dmg}; do echo "$name"; done ;; esac ;;',
    // Successful runs, newest first, as "<run id> <commit>": STUB_SUCCESS_RUN built the head, then STUB_RUNS.
    "  'run list '*'--status success'*)",
    '    [ -z "$STUB_SUCCESS_RUN" ] || echo "$STUB_SUCCESS_RUN $STUB_HEAD_SHA"',
    // STUB_RUNS_AFTER_CANCEL: finished builds that appear once a run has been reported cancelled.
    '    for run in ${STUB_RUNS:-} $([ ! -f "$STUB_STATE/cancelled" ] || echo ${STUB_RUNS_AFTER_CANCEL:-}); do echo "${run/@/ }"; done ;;',
    // The run of the head still under way; STUB_ACTIVE_RUN_AFTER_CANCEL replaces it once a run has been reported cancelled.
    "  'run list '*'--json databaseId,status '*)",
    '    if [ -f "$STUB_STATE/cancelled" ]; then active="${STUB_ACTIVE_RUN_AFTER_CANCEL:-}"; else active="${STUB_ACTIVE_RUN:-}"; fi',
    '    [ -z "$active" ] || echo "$active" ;;',
    // Each dispatch starts the next run id: 101, 102, ...
    "  'run list '*'--event workflow_dispatch'*)",
    '    for ((i = $(cat "$STUB_STATE/dispatched" 2>/dev/null || echo 0); i > 0; i--)); do echo $((100 + i)); done; echo 100 ;;',
    `  'workflow run '*) ${count('dispatched')} ;;`,
    // The jobs of a run that started: STUB_STARTED_RUNS lists the run ids with a job that began; others have none.
    "  'run view '*'--json jobs'*)",
    '    case " ${STUB_STARTED_RUNS:-} " in *" $3 "*) echo 1 ;; *) echo 0 ;; esac ;;',
    // Runs of the workflow on the ref, for telling a replaced run from one cancelled by hand: once a run
    // has been reported cancelled, STUB_NEWER_RUNS (ids of runs created after it) show beside the cancelled ones.
    "  'run list '*'--branch '*)",
    '    if [ -f "$STUB_STATE/cancelled" ]; then for id in ${STUB_CANCELLED_RUNS:-} ${STUB_NEWER_RUNS:-}; do echo "$id"; done; fi ;;',
    "  'run view '*)",
    `    ${count('view')}`,
    '    if [ "$n" -le "${STUB_VIEW_FAILS:-0}" ]; then echo "HTTP 502: Bad Gateway" >&2; exit 1; fi',
    // STUB_CANCELLED_RUNS: run ids that end cancelled, as when a newer run in the concurrency group replaces them.
    '    case " ${STUB_CANCELLED_RUNS:-} " in *" $3 "*)',
    '      touch "$STUB_STATE/cancelled"',
    '      printf \'completed\\ncancelled\\n%s\\n\' "$STUB_HEAD_SHA"; exit 0 ;;',
    '    esac',
    '    printf \'%s\\n%s\\n%s\\n\' "${STUB_RUN_STATUS:-completed}" "${STUB_RUN_CONCLUSION-success}" "$STUB_HEAD_SHA" ;;',
    "  'run download '*)",
    `    ${count('download')}`,
    '    if [ "$n" -le "${STUB_DOWNLOAD_FAILS:-0}" ]; then echo "error downloading unsigned-dmg: HTTP 502: Bad Gateway" >&2; exit 1; fi',
    '    while [ "$#" -gt 0 ]; do [ "$1" = --dir ] && dir="$2"; shift; done',
    '    mkdir -p "$dir" && cp -R "$STUB_ARTIFACT/." "$dir" ;;',
    '  *) echo "gh stub: unexpected $*" >&2; exit 3 ;;',
    'esac',
  ],
  // The public downloads of o/r, whose latest release v9.9.9 is of the commit STUB_RELEASE_SHA.
  curl: [
    'url="${!#}"; while [ "$#" -gt 1 ]; do [ "$1" = --output ] && out="$2"; shift; done',
    'case "$url" in',
    '  https://github.com/o/r/releases/latest/download/release.json)',
    '    printf \'{\\n  "tag": "v9.9.9",\\n  "commit": "%s"\\n}\\n\' "$STUB_RELEASE_SHA" > "$out" ;;',
    '  https://github.com/o/r/releases/download/v9.9.9/*) cp "$STUB_ARTIFACT/${url##*/}" "$out" ;;',
    '  *) echo "curl: (22) The requested URL returned error: 404" >&2; exit 22 ;;',
    'esac',
  ],
  // With STUB_REAL_APP_ROOT the real pgrep answers with the product's own arguments, and only
  // processes whose command line holds that folder (the fixture's) are passed on, so the test
  // never sees a 10db running on this Mac. Their command lines are not read further: what is
  // the app is for the product's own check to say. Without it, STUB_RUNNING lists pids, STUB_BRIDGE
  // those of them that are the builder bridge, STUB_PGREP_FAILS an exit status.
  pgrep: [
    'if [ -n "${STUB_REAL_APP_ROOT:-}" ]; then',
    '  listed=0; found="$(/usr/bin/pgrep "$@")" || listed=$?',
    '  [ "$listed" -le 1 ] || exit "$listed"',
    '  kept=1',
    '  for pid in $found; do',
    '    case "$(/bin/ps -ww -p "$pid" -o command= 2> /dev/null)" in',
    '      *"$STUB_REAL_APP_ROOT"*) echo "$pid"; kept=0 ;;',
    '    esac',
    '  done',
    '  exit "$kept"',
    'fi',
    '[ -z "${STUB_PGREP_FAILS:-}" ] || exit "$STUB_PGREP_FAILS"',
    'case "${!#}" in',
    '  *builder-mcp*) for pid in ${STUB_BRIDGE:-}; do echo "$pid"; done; [ -n "${STUB_BRIDGE:-}" ]; exit ;;',
    'esac',
    count('pgrep'),
    ...MISSES_ANCESTOR,
    'if [ -n "${STUB_RUNNING:-}" ] && [ "$n" -ge "${STUB_RUNNING_FROM_CALL:-1}" ] \\',
    '  && [ "$n" -le "${STUB_RUNNING_UNTIL_CALL:-999999}" ]; then',
    // As the real one: a long listing (-l) adds each process's command, which may span lines.
    '  long=""; for arg in "$@"; do case "$arg" in -*l*) long=1 ;; esac; done',
    '  for pid in $STUB_RUNNING; do',
    '    if [ -n "$long" ] && [ -n "${STUB_RUNNING_COMMAND:-}" ]; then printf \'%s %s\\n\' "$pid" "$STUB_RUNNING_COMMAND"; else echo "$pid"; fi',
    '  done',
    '  exit 0',
    'fi',
    'exit 1',
  ],
  // The files a process was started from, as lsof -Fn prints them. The real one with
  // STUB_REAL_APP_ROOT; otherwise every pid in STUB_RUNNING runs STUB_RUNNING_NAME of an app in
  // /Applications, or the file STUB_RUNNING_EXECUTABLE (a shell, for a command that only mentions
  // the app, whose text pgrep's long listing then shows as STUB_RUNNING_COMMAND), and
  // STUB_LSOF_FAILS makes lsof print nothing. STUB_LSOF_SILENT_AFTER_QUIT makes it print nothing once
  // the app was asked to quit, as it does for a process that has ended and is not yet reaped.
  lsof: [
    '[ -z "${STUB_REAL_APP_ROOT:-}" ] || exec /usr/sbin/lsof "$@"',
    '[ -z "${STUB_LSOF_FAILS:-}" ] || exit 1',
    'if [ -n "${STUB_LSOF_SILENT_AFTER_QUIT:-}" ] && grep -q "^osascript " "$STUB_LOG"; then exit 1; fi',
    'while [ "$#" -gt 0 ]; do [ "$1" = -p ] && pid="$2"; shift; done',
    'case " ${STUB_RUNNING:-} " in',
    '  *" $pid "*) printf \'p%s\\nn%s\\n\' "$pid" "${STUB_RUNNING_EXECUTABLE:-/Applications/10db.app/Contents/MacOS/${STUB_RUNNING_NAME:-tendb-desktop}}" ;;',
    '  *) exit 1 ;;',
    'esac',
  ],
  sqlite3: [
    '[ -z "${STUB_SQLITE_FAILS:-}" ] || { echo "Error: disk I/O error" >&2; exit 1; }',
    '[ -z "${STUB_SQLITE_INTERRUPTS:-}" ] || { kill -INT "$PPID"; exit 0; }',
    'case "$2" in',
    '  ".backup \'"*"\'") target=${2#".backup \'"}; cp "$1" "${target%"\'"}" ;;',
    '  *) echo "sqlite3 stub: unexpected $*" >&2; exit 3 ;;',
    'esac',
  ],
  hdiutil: [
    'case "$1" in',
    '  attach) [ -z "${STUB_ATTACH_FAILS:-}" ] || exit 1',
    '    while [ "$#" -gt 0 ]; do [ "$1" = -mountpoint ] && mount="$2"; shift; done',
    '    cp -R "$STUB_DMG_CONTENTS/." "$mount" ;;',
    '  detach) [ -z "${STUB_DETACH_INTERRUPTS:-}" ] || kill -INT "$PPID"',
    '    [ -z "${STUB_DETACH_FAILS:-}" ] || exit 16 ;;',
    '  *) exit 3 ;;',
    'esac',
  ],
  ditto: [
    'case "$1" in',
    // ditto -c -k --keepParent <bundle> <zip>
    '  -c) [ -z "${STUB_ZIP_FAILS:-}" ] || exit 1',
    '    if [ -n "${STUB_ZIP_CORRUPT:-}" ]; then echo junk > "$5"; exit 0; fi',
    '    tar -cf "$5" -C "$(dirname "$4")" "$(basename "$4")" ;;',
    // ditto -x -k <zip> <dir>
    '  -x) [ -z "${STUB_UNPACK_FAILS:-}" ] || exit 1',
    '    mkdir -p "$4" && tar -xf "$3" -C "$4" ;;',
    // ditto <bundle> <bundle>: a partial copy on failure, the stuck one with a folder rm -rf can't empty.
    '  *) if [ -n "${STUB_DITTO_FAILS:-}" ]; then',
    '      mkdir -p "$2/Contents/locked" && touch "$2/Contents/locked/file"',
    '      [ "$STUB_DITTO_FAILS" != stuck ] || chmod 555 "$2/Contents/locked"',
    '      exit 1',
    '    fi',
    '    cp -R "$1" "$2"',
    '    [ -z "${STUB_DITTO_INTERRUPTS:-}" ] || kill -INT "$PPID" ;;',
    'esac',
  ],
  unzip: [
    'case "$1" in',
    '  -tq) tar -tf "$2" > /dev/null 2>&1 ;;',
    '  -Z1) tar -tf "$2" ;;',
    '  *) exit 3 ;;',
    'esac',
  ],
  lsregister: ['[ -z "${STUB_LSREGISTER_FAILS:-}" ] || exit 1'],
  // A clock that moves a second on every call, so two reads of it in one run differ.
  date: [
    'if [ -n "${STUB_CLOCK:-}" ] && [ "$*" = "-u +%Y%m%dT%H%M%SZ" ]; then',
    `  ${count('date')}`,
    '  printf \'20261029T1200%02dZ\\n\' "$n"',
    '  exit 0',
    'fi',
    'exec /bin/date "$@"',
  ],
  // Fails the first STUB_MV_UNPACK_FAILS moves of a bundle out of an unpack folder, and with
  // STUB_MV_NEXT_FAILS the move of a finished stage into place.
  mv: [
    'case "$1" in',
    '  */.unpack.*)',
    '    if [ -n "${STUB_MV_UNPACK_FAILS:-}" ]; then',
    `      ${count('mv-unpack')}`,
    '      [ "$n" -gt "$STUB_MV_UNPACK_FAILS" ] || exit 1',
    '    fi ;;',
    '  *.next) [ -z "${STUB_MV_NEXT_FAILS:-}" ] || exit 1 ;;',
    // As macOS refuses it when the app that asks is not allowed to change other apps.
    '  */Applications/10db.app) [ -z "${STUB_MV_APP_REFUSED:-}" ] || { echo "Operation not permitted" >&2; exit 1; } ;;',
    'esac',
    'exec /bin/mv "$@"',
  ],
  // With STUB_CP_DMG_FAILS, a DMG copied somewhere runs out of room part way, as on a full disk.
  cp: [
    'if [ -n "${STUB_CP_DMG_FAILS:-}" ]; then',
    '  case "$1" in',
    '    *.dmg) echo partial > "$2/$(basename "$1")"; exit 1 ;;',
    '  esac',
    'fi',
    'exec /bin/cp "$@"',
  ],
  xattr: ['exit 0'],
  // An installed app signed by STUB_APP_TEAM (once a test gave it a Contents/_CodeSignature) and a DMG
  // signed by STUB_DMG_TEAM. A check passes when Apple's own chain is asked for and, where the rule
  // names a team, it is the DMG's.
  codesign: [
    'case "$1 ${!#}" in',
    '  --display\\ *.app) echo "TeamIdentifier=${STUB_APP_TEAM:-not set}" >&2 ;;',
    '  --display\\ *) [ -n "${STUB_DMG_TEAM:-}" ] ;;',
    '  --verify\\ *) case "$*" in *"anchor apple generic"*) ;; *) exit 3 ;; esac',
    '    case "$*" in *"subject.OU"*"= \\"${STUB_DMG_TEAM:-none}\\""*) exit 0 ;; *"subject.OU"*) ;; *) [ -z "${STUB_DMG_TEAM:-}" ] || exit 0 ;; esac',
    '    echo "code failed to satisfy specified code requirement(s)" >&2; exit 3 ;;',
    'esac',
  ],
  // Asks the running app to quit and starts it again. A quit request through osascript (what ⌘Q does)
  // can end the pids in STUB_QUIT_KILLS, and a signal sent through kill those in STUB_SIGNAL_KILLS,
  // as an app that quits would. With STUB_REAL_APP_ROOT it signals for real, but only a process whose
  // command line holds that folder, and refuses any other: it is logged either way.
  kill: [
    'if [ -n "${STUB_REAL_APP_ROOT:-}" ]; then',
    '  case "$(/bin/ps -ww -p "${!#}" -o command= 2> /dev/null)" in',
    '    *"$STUB_REAL_APP_ROOT"*) exec /bin/kill "$@" ;;',
    '  esac',
    '  echo "kill stub: ${!#} is no process of this test" >&2',
    '  exit 1',
    'fi',
    '[ -z "${STUB_SIGNAL_KILLS:-}" ] || kill $STUB_SIGNAL_KILLS',
  ],
  osascript: [
    '[ -z "${STUB_OSASCRIPT_FAILS:-}" ] || { echo "execution error: Not authorized to send Apple events (-1743)" >&2; exit 1; }',
    '[ -z "${STUB_QUIT_KILLS:-}" ] || kill $STUB_QUIT_KILLS',
  ],
  open: ['[ -z "${STUB_OPEN_FAILS:-}" ] || exit 1'],
};

/** A process the sandbox started and ends with `remove()`. */
export interface FixtureProcess {
  readonly pid: number;
  alive(): boolean;
}

export interface InstalledAppSandbox {
  readonly root: string;
  readonly applications: string;
  readonly dataDir: string;
  /** Where the zipped previous app is kept: `10db-previous` beside the data directory. */
  readonly previousDir: string;
  readonly lsregister: string;
  /** Runs a script under scripts/release/ with the stubs first on PATH. */
  run(
    script: string,
    args: readonly string[],
    env?: Record<string, string>,
  ): { status: number | null; stdout: string; stderr: string };
  /**
   * Runs a script under scripts/release/ as a real child of a running app: a copy of the fixture
   * program named tendb-desktop in `<root>/running/10db.app` starts one named tendb-node, which
   * starts the script. pgrep, lsof and kill are the real ones, narrowed to processes of this
   * sandbox (`STUB_REAL_APP_ROOT`, which `run` takes too for tests that start their own). Returns
   * when the script is done and the window (held by `windowUntil`, a file the script writes when it
   * ends) has gone.
   */
  runUnderApp(
    script: string,
    args: readonly string[],
    options: { windowUntil: string; daemonGivesPids: boolean; env?: Record<string, string> },
  ): { stdout: string; stderr: string };
  /** The pid the window or daemon of the last `runUnderApp` recorded. */
  pidOf(role: 'window' | 'daemon'): number;
  /**
   * Starts an idle process running the fixture program as `name` in the bundle `bundle` (a folder
   * named like `10db.app`, which this makes), with these arguments.
   */
  startApp(
    bundle: string,
    name: 'tendb-desktop' | 'tendb-node',
    args?: readonly string[],
  ): FixtureProcess;
  /** Starts `/bin/bash -c <script>`: a process that is no executable of an app, whatever it says. */
  startObserver(script: string): FixtureProcess;
  /** One line per stub call, `<tool> <args>`. */
  calls(): string[];
  /** The marker file inside an app bundle, or null when the bundle has none. */
  marker(appPath: string): string | null;
  /** Every entry of a directory, sorted; empty when it does not exist. */
  list(dir: string): string[];
  writeApp(path: string, marker: string): void;
  /** Writes `<previousDir>/<name>` holding one bundle named `top` with this marker. */
  writeZip(name: string, top: string, marker: string, options?: { infoPlist?: boolean }): void;
  /** The marker of the bundle `top` inside `<previousDir>/<name>`. */
  zipMarker(name: string, top?: string): string;
  /** Writes a database backup folder `10db-backup-<suffix>` last changed `ageSeconds` ago. */
  writeBackup(suffix: string, ageSeconds: number): void;
  /** Replaces the apps inside the DMG with these names. */
  setDmgApps(names: readonly string[]): void;
  /** Rewrites SHA256SUMS so it no longer matches the DMG. */
  corruptChecksum(): void;
  remove(): void;
}

export function installedAppSandbox(): InstalledAppSandbox {
  const root = mkdtempSync(join(tmpdir(), 'installed-app-'));
  const bin = join(root, 'bin');
  const state = join(root, 'state');
  const applications = join(root, 'Applications');
  const support = join(root, 'Application Support');
  const dataDir = join(support, '10db');
  const previousDir = join(support, '10db-previous');
  const artifact = join(root, 'artifact');
  const dmgContents = join(root, 'dmg-contents');
  const scratch = join(root, 'scratch');
  const log = join(state, 'calls.log');
  for (const dir of [bin, state, applications, dataDir, artifact, dmgContents, scratch]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const [tool, body] of Object.entries(STUBS)) {
    writeFileSync(
      join(bin, tool),
      ['#!/bin/bash', `printf '%s\\n' "${tool} $*" >> "$STUB_LOG"`, ...body, ''].join('\n'),
      { mode: 0o755 },
    );
  }

  const writeApp = (path: string, marker: string): void => {
    mkdirSync(join(path, 'Contents'), { recursive: true });
    writeFileSync(join(path, 'Contents', 'Info.plist'), '<plist/>');
    writeFileSync(join(path, 'Contents', 'marker'), marker);
  };
  writeApp(join(applications, '10db.app'), 'old build');
  writeApp(join(dmgContents, '10db.app'), 'new build');
  writeFileSync(join(dataDir, '10db.sqlite'), 'the database');
  const dmg = 'disk image bytes';
  writeFileSync(join(artifact, DMG_NAME), dmg);
  const sum = createHash('sha256').update(dmg).digest('hex');
  writeFileSync(join(artifact, 'SHA256SUMS'), `${sum}  ${DMG_NAME}\n`);

  const tar = (args: readonly string[]): string => {
    const result = spawnSync('tar', args, { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`tar ${args.join(' ')}: ${result.stderr}`);
    return result.stdout;
  };

  /** Puts a copy of the fixture program in a bundle's MacOS folder under this name. */
  const copyFixture = (macos: string, name: string): void => {
    mkdirSync(macos, { recursive: true });
    copyFileSync(fixtureExecutable(), join(macos, name));
    chmodSync(join(macos, name), 0o755);
  };
  const started: ChildProcess[] = [];
  const track = (child: ChildProcess): FixtureProcess => {
    started.push(child);
    if (child.pid === undefined) throw new Error('the fixture process did not start');
    const pid = child.pid;
    return {
      pid,
      // A process that was signalled and not yet reaped is a zombie (state Z), which is not alive.
      alive: () => {
        const listed = spawnSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], {
          encoding: 'utf8',
        });
        const state = listed.stdout.trim();
        return state !== '' && !state.startsWith('Z');
      },
    };
  };

  const scriptEnv = (env: Record<string, string>): Record<string, string> => ({
    PATH: `${bin}:/usr/bin:/bin`,
    HOME: root,
    TMPDIR: root,
    TENDB_INSTALL_APPLICATIONS_DIR: applications,
    TENDB_INSTALL_DATA_DIR: dataDir,
    TENDB_INSTALL_LSREGISTER: join(bin, 'lsregister'),
    TENDB_INSTALL_POLL_SECONDS: '0',
    STUB_LOG: log,
    STUB_STATE: state,
    STUB_HEAD_SHA: HEAD_SHA,
    STUB_SUCCESS_RUN: '42',
    STUB_ARTIFACT: artifact,
    STUB_DMG_CONTENTS: dmgContents,
    ...env,
  });

  return {
    root,
    applications,
    dataDir,
    previousDir,
    lsregister: join(bin, 'lsregister'),
    run(script, args, env = {}) {
      const result = spawnSync('/bin/bash', [join(repoRoot, 'scripts/release', script), ...args], {
        cwd: root,
        encoding: 'utf8',
        env: scriptEnv(env),
      });
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    },
    runUnderApp(script, args, { windowUntil, daemonGivesPids, env = {} }) {
      const macos = join(root, 'running', '10db.app', 'Contents', 'MacOS');
      copyFixture(macos, 'tendb-desktop');
      copyFixture(macos, 'tendb-node');
      // Returns once the script's output closes as well, so after the script, not with the window.
      const result = spawnSync(join(macos, 'tendb-desktop'), args, {
        cwd: root,
        encoding: 'utf8',
        timeout: 30_000,
        env: scriptEnv({
          FIXTURE_ROLE: 'window',
          STUB_REAL_APP_ROOT: root,
          STUB_INSTALL_SCRIPT: join(repoRoot, 'scripts/release', script),
          STUB_WINDOW_UNTIL: windowUntil,
          ...(daemonGivesPids ? { STUB_DAEMON_GIVES_PIDS: '1' } : {}),
          ...env,
        }),
      });
      return { stdout: result.stdout, stderr: result.stderr };
    },
    pidOf: (role) => Number(readFileSync(join(state, `${role}.pid`), 'utf8')),
    startApp(bundle, name, args = []) {
      const macos = join(bundle, 'Contents', 'MacOS');
      copyFixture(macos, name);
      return track(
        spawn(join(macos, name), args, { stdio: 'ignore', env: { FIXTURE_ROLE: 'idle' } }),
      );
    },
    startObserver(script) {
      return track(spawn('/bin/bash', ['-c', script], { stdio: 'ignore' }));
    },
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []),
    marker(appPath) {
      const file = join(appPath, 'Contents', 'marker');
      return existsSync(file) ? readFileSync(file, 'utf8') : null;
    },
    list: (dir) => (existsSync(dir) ? readdirSync(dir).sort() : []),
    writeApp,
    writeZip(name, top, marker, { infoPlist = true } = {}) {
      const staging = mkdtempSync(join(scratch, 'zip-'));
      writeApp(join(staging, top), marker);
      if (!infoPlist) rmSync(join(staging, top, 'Contents', 'Info.plist'));
      mkdirSync(previousDir, { recursive: true });
      tar(['-cf', join(previousDir, name), '-C', staging, top]);
    },
    zipMarker: (name, top = '10db.app') =>
      tar(['-xOf', join(previousDir, name), `${top}/Contents/marker`]),
    writeBackup(suffix, ageSeconds) {
      const dir = join(support, `10db-backup-${suffix}`);
      mkdirSync(dir);
      writeFileSync(join(dir, '10db.sqlite'), 'backup');
      const when = Date.now() / 1000 - ageSeconds;
      utimesSync(dir, when, when);
    },
    setDmgApps(names) {
      rmSync(dmgContents, { recursive: true, force: true });
      mkdirSync(dmgContents);
      for (const name of names) writeApp(join(dmgContents, name), 'new build');
    },
    corruptChecksum() {
      writeFileSync(join(artifact, 'SHA256SUMS'), `${'0'.repeat(64)}  ${DMG_NAME}\n`);
    },
    remove() {
      for (const child of started) child.kill('SIGKILL');
      spawnSync('chmod', ['-R', 'u+w', root]);
      rmSync(root, { recursive: true, force: true });
    },
  };
}
