import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createBareRepo,
  createGateSandbox,
  createThrowawayRepo,
  envWithoutGitVariables,
  type BareRepo,
  type GateSandbox,
  type ThrowawayRepo,
} from './fixtures';
import { readRepoFile, repoRoot } from './workspace';

// /bin/bash, not bash from PATH: macOS ships bash 3.2 there, and every script must run on it.
// The script is run from the sandbox's link, because it writes `.gate/` beside its own path.
function runGate(sandbox: GateSandbox, env: Record<string, string>) {
  const result = spawnSync('/bin/bash', [join(sandbox.dir, 'scripts/gate.sh')], {
    cwd: sandbox.dir,
    encoding: 'utf8',
    // CI's test and e2e jobs export these for their own gate, and this gate must not inherit them.
    env: {
      ...envWithoutGitVariables(),
      GATE_TEST_ARGS: undefined,
      GATE_E2E_ARGS: undefined,
      // The slot is the Mac's, not this sandbox's; heavy-slot.sh sets this for the gate it starts.
      HEAVY_SLOT_HELD: '1',
      ...env,
    },
  });
  const lines = result.stdout.trim().split('\n');
  return { status: result.status, last: lines.at(-1) ?? '', stdout: result.stdout };
}

/**
 * A directory holding a `cargo` and a `pnpm` that always fail, so the rust step goes red on its
 * first command instead of building the sidecar, which is slow on a cold CI runner.
 */
function failingCargoDir(): string {
  const dir = mkdtempSync(join(tmpdir(), '10db-fake-cargo-'));
  for (const tool of ['cargo', 'pnpm']) {
    writeFileSync(join(dir, tool), '#!/bin/sh\nexit 1\n');
    chmodSync(join(dir, tool), 0o755);
  }
  return dir;
}

/** A directory holding a `cargo`, a `pnpm` and a `make` (CI's image has none) that fail after printing `message`, as cargo does when its network is closed. */
function noisyCargoDir(message: string): string {
  const dir = mkdtempSync(join(tmpdir(), '10db-noisy-cargo-'));
  for (const tool of ['cargo', 'pnpm', 'make']) {
    writeFileSync(join(dir, tool), `#!/bin/sh\necho '${message}' >&2\nexit 101\n`);
    chmodSync(join(dir, tool), 0o755);
  }
  return dir;
}

/** A directory holding a `pnpm` that takes a second and passes, so a step's time is above zero. */
function slowPnpmDir(): string {
  const dir = mkdtempSync(join(tmpdir(), '10db-slow-pnpm-'));
  writeFileSync(join(dir, 'pnpm'), '#!/bin/sh\nsleep 1\n');
  chmodSync(join(dir, 'pnpm'), 0o755);
  return dir;
}

/**
 * The checkout's `.gate/` logs with their modification times. `make gate` writes `test.log` while
 * this file runs, so that one log is left out.
 */
/**
 * When each of `names` in the checkout's .gate/ was last written, null for one that is not there. Only
 * the logs a run would write are read: a gate or precheck running this test writes its own logs
 * there meanwhile.
 */
function checkoutGateLogs(names: readonly string[]): Record<string, number | null> {
  const dir = resolve(repoRoot, '.gate');
  return Object.fromEntries(
    names.map((name) => {
      const path = resolve(dir, name);
      return [name, existsSync(path) ? statSync(path).mtimeMs : null];
    }),
  );
}

describe('scripts/gate.sh', () => {
  let sandbox: GateSandbox;

  beforeEach(() => {
    sandbox = createGateSandbox(repoRoot);
  });

  afterEach(() => {
    sandbox.remove();
  });

  it('prints one PASS summary line when the selected steps pass', () => {
    const { status, last } = runGate(sandbox, { GATE_STEPS: 'format' });
    expect(status).toBe(0);
    expect(last).toMatch(/^GATE PASS format \d+s \(\d+s\)$/);
  }, 60_000);

  it("records each step's seconds", () => {
    const slow = slowPnpmDir();
    try {
      const { status, last } = runGate(sandbox, {
        GATE_STEPS: 'format',
        PATH: `${slow}:${process.env['PATH'] ?? ''}`,
      });
      expect(status).toBe(0);
      expect(last).toMatch(/^GATE PASS format [1-9]\d*s \([1-9]\d*s\)$/);
    } finally {
      rmSync(slow, { recursive: true, force: true });
    }
  });

  it('lists every step in the order it ran, failed ones with their seconds too', () => {
    const { status, last } = runGate(sandbox, {
      GATE_STEPS: 'rust fail-probe',
      GATE_SKIP_RUST: '1',
    });
    expect(status).toBe(1);
    expect(last).toMatch(
      /^GATE FAIL: fail-probe — logs in \.gate\/; rust skipped · fail-probe \d+s \(\d+s\)$/,
    );
  });

  it('reports rust as skipped, not failed, when cargo is missing', () => {
    // A PATH without cargo but with node and pnpm.
    const path = [resolve(process.execPath, '..'), '/usr/bin', '/bin'].join(':');
    // GATE_SKIP_RUST may be set around this run; clear it so this proves the cargo path.
    const { status, last } = runGate(sandbox, {
      GATE_STEPS: 'rust',
      GATE_SKIP_RUST: '',
      PATH: path,
    });
    expect(status).toBe(0);
    expect(last).toMatch(/^GATE PASS rust skipped \(\d+s\)$/);
  });

  it('runs rust whenever cargo is on PATH and GATE_SKIP_RUST is unset', () => {
    const fake = failingCargoDir();
    try {
      // GATE_SKIP_RUST may be set around this run; clear it for this case.
      const { status, last } = runGate(sandbox, {
        GATE_STEPS: 'rust',
        GATE_SKIP_RUST: '',
        PATH: `${fake}:${process.env['PATH'] ?? ''}`,
      });
      expect(status).toBe(1);
      expect(last).toMatch(/^GATE FAIL: rust — /);
    } finally {
      rmSync(fake, { recursive: true, force: true });
    }
  });

  describe('a rust step that cannot reach crates.io', () => {
    const HOSTS = 'index.crates.io and static.crates.io';

    it.each([
      [
        'a closed proxy',
        'warning: spurious network error: CONNECT tunnel failed, response 403',
        true,
      ],
      ['an unrelated error', 'error: could not compile `shell`', false],
    ])('%s: names the hosts only when the network is the cause', (_name, message, named) => {
      const fake = noisyCargoDir(message);
      try {
        const { status, last, stdout } = runGate(sandbox, {
          GATE_STEPS: 'rust',
          GATE_SKIP_RUST: '',
          PATH: `${fake}:${process.env['PATH'] ?? ''}`,
        });
        const log = readFileSync(join(sandbox.dir, '.gate', 'rust.log'), 'utf8');
        expect(status).toBe(1);
        expect(last).toMatch(/^GATE FAIL: rust — /);
        // Before the summary line, which stays the last line.
        expect(stdout.includes(HOSTS), `${stdout}\n--- rust.log\n${log}`).toBe(named);
        expect(log.includes(HOSTS)).toBe(named);
      } finally {
        rmSync(fake, { recursive: true, force: true });
      }
    });
  });

  it('reports rust as skipped when GATE_SKIP_RUST=1, even with cargo on PATH', () => {
    const fake = failingCargoDir();
    try {
      const path = `${fake}:${process.env['PATH'] ?? ''}`;
      const { status, last } = runGate(sandbox, {
        GATE_STEPS: 'rust',
        GATE_SKIP_RUST: '1',
        PATH: path,
      });
      expect(status).toBe(0);
      expect(last).toMatch(/^GATE PASS rust skipped \(\d+s\)$/);
    } finally {
      rmSync(fake, { recursive: true, force: true });
    }
  });

  // A pnpm that fails, so a run that starts the e2e step fails fast: only TENDB_SANDBOX=1, as the
  // tests' SANDBOXED reads it, skips it.
  it.each([
    ['1', 'skips', /^GATE PASS e2e skipped \(sandboxed\) \(\d+s\)$/],
    ['0', 'runs', /^GATE FAIL: e2e — logs in \.gate\/; e2e \d+s \(\d+s\)$/],
    ['yes', 'runs', /^GATE FAIL: e2e — logs in \.gate\/; e2e \d+s \(\d+s\)$/],
  ])('with TENDB_SANDBOX=%s, %s e2e', (value, _outcome, summary) => {
    const fake = failingCargoDir();
    try {
      const { last } = runGate(sandbox, {
        GATE_STEPS: 'e2e',
        TENDB_SANDBOX: value,
        PATH: `${fake}:${process.env['PATH'] ?? ''}`,
      });
      expect(last).toMatch(summary);
    } finally {
      rmSync(fake, { recursive: true, force: true });
    }
  });

  const TEST = 'test';
  const E2E = '--filter @10db/desktop e2e';
  it.each([
    { name: 'tests, unset', step: 'test', command: TEST, env: {}, args: '' },
    { name: 'tests, empty', step: 'test', command: TEST, env: { GATE_TEST_ARGS: '' }, args: '' },
    {
      name: 'tests, one shard',
      step: 'test',
      command: TEST,
      env: { GATE_TEST_ARGS: '--shard=2/4 --bail=0' },
      args: ' --shard=2/4 --bail=0',
    },
    { name: 'e2e, unset', step: 'e2e', command: E2E, env: {}, args: '' },
    {
      name: 'e2e, one shard',
      step: 'e2e',
      command: E2E,
      env: { GATE_E2E_ARGS: '--shard=1/2' },
      args: ' --shard=1/2',
    },
  ])(
    'hands its arguments to the step and its rerun command, and prints its output as it runs: $name',
    ({ step, command, env, args }) => {
      const fake = mkdtempSync(join(tmpdir(), '10db-fake-pnpm-'));
      writeFileSync(join(fake, 'pnpm'), '#!/bin/sh\necho "pnpm saw: $*"\nexit 1\n');
      chmodSync(join(fake, 'pnpm'), 0o755);
      try {
        const { stdout } = runGate(sandbox, {
          ...env,
          GATE_STEPS: step,
          TENDB_SANDBOX: '',
          PATH: `${fake}:${process.env['PATH'] ?? ''}`,
        });
        expect(stdout).toContain(
          `FAILED ${step}: pnpm ${command}${args} (log .gate/${step}.log)\n`,
        );
        expect(readFileSync(join(sandbox.dir, `.gate/${step}.log`), 'utf8')).toContain(
          `pnpm saw: -s ${command}${args}\n`,
        );
        // A test or e2e step that hangs until the gate's timeout still shows how far it got.
        expect(stdout).toContain(`pnpm saw: -s ${command}${args}\n`);
      } finally {
        rmSync(fake, { recursive: true, force: true });
      }
    },
  );

  it('names the failing step and exits non-zero', () => {
    const { status, last } = runGate(sandbox, { GATE_STEPS: 'fail-probe' });
    expect(status).toBe(1);
    expect(last).toMatch(/^GATE FAIL: fail-probe — logs in \.gate\/; fail-probe \d+s \(\d+s\)$/);
  });

  it('names each failing step with the command that reruns it, above the summary line', () => {
    const { status, last, stdout } = runGate(sandbox, { GATE_STEPS: 'format fail-probe' });
    expect(status).toBe(1);
    expect(stdout).toContain('FAILED fail-probe: false (log .gate/fail-probe.log)\n');
    expect(stdout).not.toContain('FAILED format');
    expect(last).toMatch(/^GATE FAIL: fail-probe — /);
  }, 60_000);

  it("writes nothing under the checkout's .gate/", () => {
    const logs = ['format.log', 'fail-probe.log'];
    const before = checkoutGateLogs(logs);
    runGate(sandbox, { GATE_STEPS: 'format fail-probe' });
    expect(checkoutGateLogs(logs)).toEqual(before);
  }, 60_000);

  it('leaves only the logs of its own run in .gate/', () => {
    // A rust log from an earlier run with cargo: this run skips rust, so nothing rewrites it.
    mkdirSync(join(sandbox.dir, '.gate'));
    writeFileSync(join(sandbox.dir, '.gate', 'rust.log'), 'left by an earlier run\n');
    const { status } = runGate(sandbox, { GATE_STEPS: 'format' });
    expect(status).toBe(0);
    expect(readdirSync(join(sandbox.dir, '.gate'))).toEqual(['format.log']);
  }, 60_000);

  it('runs the e2e step by default, after build', () => {
    const steps =
      /^ALL_STEPS=\(([^)]*)\)$/m.exec(readRepoFile('scripts/gate.sh'))?.[1]?.split(' ') ?? [];
    expect(steps).toContain('e2e');
    expect(steps.indexOf('e2e')).toBeGreaterThan(steps.indexOf('build'));
  });
});

describe('scripts/check.sh', () => {
  let bare: BareRepo | undefined;
  let repo: ThrowawayRepo;

  // A repository whose `main` holds the base commit; `feat/x` is checked out with a passing probe.
  beforeEach(() => {
    repo = createThrowawayRepo('10db-check');
    symlinkSync(resolve(repoRoot, 'node_modules'), join(repo.dir, 'node_modules'));
    repo.stage('package.json', '{"name":"probe","private":true,"type":"module"}\n');
    repo.stage('vitest.config.js', 'export default { test: { globals: true } };\n');
    repo.stage(
      'vite.config.ts',
      "export default { lint: { ignorePatterns: ['node_modules/**'], rules: { 'no-debugger': 'error' } } };\n",
    );
    repo.stage('probe.test.js', "it('passes', () => {});\n");
    repo.commit('chore(repo): add probe');
    repo.git('branch', 'main');
  });

  afterEach(() => {
    repo.remove();
    bare?.remove();
    bare = undefined;
  });

  // /bin/bash, not bash from PATH: macOS ships bash 3.2 there, and the script must run on it.
  const check = () => {
    const result = spawnSync('/bin/bash', [resolve(repoRoot, 'scripts/check.sh')], {
      cwd: repo.dir,
      encoding: 'utf8',
      env: repo.env,
    });
    return {
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
      last: result.stdout.trim().split('\n').at(-1) ?? '',
    };
  };

  it('exits 0 on a clean tree, where no test file changed', () => {
    // make check can run on a clean tree. --passWithNoTests is defensive.
    const { status, last } = check();
    expect(status).toBe(0);
    expect(last).toBe('CHECK PASS');
  });

  it('runs the tests of a committed but unpushed change', () => {
    repo.stage('broken.test.js', "it('fails', () => { throw new Error('committed failure'); });\n");
    repo.commit('test(repo): add a failing test');
    const { status, output } = check();
    expect(status).not.toBe(0);
    expect(output).toContain('committed failure');
  });

  it('lints a committed but unpushed change', () => {
    repo.stage('lint-me.js', 'debugger;\n');
    repo.commit('feat(repo): add a lint error');
    const { status, output } = check();
    expect(status).not.toBe(0);
    expect(output).toContain('no-debugger');
  });

  it('measures from the upstream branch, so already pushed commits are not re-checked', () => {
    bare = createBareRepo('10db-check-remote');
    repo.stage('broken.test.js', "it('fails', () => { throw new Error('pushed failure'); });\n");
    repo.commit('test(repo): add a failing test');
    repo.git('remote', 'add', 'origin', bare.dir);
    repo.git('push', '-q', '-u', 'origin', 'feat/x');
    repo.stage('fine.test.js', "it('also passes', () => {});\n");
    repo.commit('test(repo): add a passing test');
    const { status, last } = check();
    expect(status).toBe(0);
    expect(last).toBe('CHECK PASS');
  });
});

describe('shell scripts', () => {
  // Bash 4+ features that fail on macOS /bin/bash 3.2 only when the line runs.
  const BASH4 = /\b(mapfile|readarray|coproc)\b|declare -[aA]*A|\$\{\w+(,,|\^\^)\}|;;&|&>>/;

  it.each(globSync('scripts/**/*.sh', { cwd: repoRoot }).sort())(
    '%s avoids bash 4 features',
    (path) => {
      const offending = readRepoFile(path)
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('#') && BASH4.test(line));
      expect(offending).toEqual([]);
    },
  );
});
