import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAllDocuments } from 'yaml';
import { z } from 'zod';
import { createThrowawayRepo, fakeGithubToken, SANDBOXED, type ThrowawayRepo } from './fixtures';
import { COMMENT_MARKER } from './test-report';
import { readRepoFile, repoRoot } from './workspace';
import {
  parseWorkflow,
  readWorkflow,
  stepsOf,
  workflowCheckNames,
  workflowJobNames,
  workflowPaths,
} from './workflows';

const CI = '.github/workflows/ci.yml';

/** The part of a pnpm-lock.yaml document that says which Playwright the desktop e2e step runs. */
const LockfileDocument = z.object({
  importers: z.record(
    z.string(),
    z.object({
      devDependencies: z.record(z.string(), z.object({ version: z.string() })).optional(),
    }),
  ),
});

/** pnpm writes the lock of pnpm itself and the workspace's lock as two YAML documents in one file. */
function lockedPlaywrightVersion(): string {
  const versions = parseAllDocuments(readRepoFile('pnpm-lock.yaml')).map((document) => {
    const lock = LockfileDocument.parse(document.toJS());
    return lock.importers['apps/desktop']?.devDependencies?.['@playwright/test']?.version;
  });
  return versions.find((version) => version !== undefined) ?? '';
}

/** The jobs that run scripts/gate.sh, and the jobs among them that run in the Playwright image. */
const GATE_JOBS = ['gate-static', 'gate-test', 'gate-e2e'];
const CONTAINER_JOBS = ['gate-e2e'];
/** The informational jobs that comment on a pull request, which no ruleset may require. */
const REPORT_JOBS = ['test-report', 'test-report-post'];
/** The job that asks for a red main's failed jobs to run again, then for the report. */
const MAIN_RED_JOB = 'main-red';
const MAIN_FAILURES = '.github/workflows/main-failures.yml';
/** The job that asks for a pull request's desktop job to run again that no macOS runner took. */
const RERUN_DESKTOP_JOB = 'rerun-desktop';
const CI_RERUN = '.github/workflows/ci-rerun.yml';
/** The note GitHub leaves on a job no hosted runner took. */
const NO_RUNNER = 'The job was not acquired by Runner of type hosted even after multiple attempts';
const Permissions = z.record(z.string(), z.string());
const StepMinutes = z.number().positive();

function containerOf(job: string): { image?: string | undefined; options?: string | undefined } {
  const container = readWorkflow(CI).jobs[job]?.container;
  return typeof container === 'string' ? { image: container } : (container ?? {});
}

/** Runs the step of a job that asks for another workflow, against a gh that answers from `env`. */
function runAskingStep(job: string, workflow: string, env: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), '10db-rerun-'));
  try {
    writeFileSync(
      join(root, 'gh'),
      `#!/bin/bash
case "$*" in
  *annotations*) echo "$NOTE" ;;
  *jobs*) echo "$JOBS" ;;
  workflow*) echo "asked: $*" ;;
esac
`,
      { mode: 0o755 },
    );
    const script = readWorkflow(`.github/workflows/${workflow}.yml`).jobs[job]?.steps?.[0]?.run;
    return spawnSync('bash', ['-eo', 'pipefail', '-c', script ?? 'exit 1'], {
      encoding: 'utf8',
      env: {
        PATH: `${root}:${process.env['PATH'] ?? ''}`,
        GH_REPO: 'o/r',
        GITHUB_RUN_ID: '42',
        ...env,
      },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// actionlint and zizmor fail when a repository has no workflow, so the throwaway repo needs one.
const PROBE_WORKFLOW = `name: probe
on: workflow_dispatch
permissions: {}
jobs:
  probe:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
    steps:
      - run: echo ok
`;

describe('CI workflow', () => {
  it('has the required checks as jobs, and the two scope jobs, which decide what runs', () => {
    expect(workflowJobNames(CI)).toEqual([
      'release-scope',
      ...GATE_JOBS,
      'desktop-scope',
      'desktop',
      'policy',
      'dependency-review',
      'cargo-deny',
      MAIN_RED_JOB,
      RERUN_DESKTOP_JOB,
      ...REPORT_JOBS,
    ]);
  });

  it('looks at every push to main that a required job left red', () => {
    const { jobs } = readWorkflow(CI);
    const job = jobs[MAIN_RED_JOB];
    const required = Object.keys(jobs).filter(
      (name) => ![MAIN_RED_JOB, RERUN_DESKTOP_JOB, 'release-scope', ...REPORT_JOBS].includes(name),
    );
    expect([job?.needs].flat().sort()).toEqual(required.sort());
    // A job no runner took is "cancelled" in the API but "abandoned" in needs, which GitHub doesn't document.
    expect(job?.if?.replace(/\s+/g, ' ')).toBe(
      "${{ always() && github.event_name == 'push' && github.ref == 'refs/heads/main' && " +
        "(contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled') || " +
        "contains(needs.*.result, 'abandoned')) }}",
    );
    // A run can't rerun itself while this job is part of it, so another workflow does it.
    expect(job?.permissions).toEqual({ actions: 'write', checks: 'read' });
    expect(job?.steps?.filter((step) => step.uses !== undefined)).toEqual([]);
    expect(Object.keys(readWorkflow(CI_RERUN).on)).toEqual(['workflow_dispatch']);
    // The run id is an input: spliced into `run:` it could run code.
    const steps = [CI_RERUN, MAIN_FAILURES].flatMap((path) =>
      Object.values(readWorkflow(path).jobs).flatMap((each) => stepsOf(each)),
    );
    expect(steps.filter((step) => step.run?.includes('${{'))).toEqual([]);
  });

  it.each([
    ['a first failure', 1, 'failure 7', '', 'ci-rerun.yml'],
    ['a first try no Mac took', 1, 'cancelled 7', NO_RUNNER, 'ci-rerun.yml'],
    ['a failure that came back', 2, 'failure 7', '', 'main-failures.yml'],
    ['a second try no Mac took', 2, 'cancelled 7', NO_RUNNER, 'ci-rerun.yml'],
    [
      'a failure beside a job no Mac took',
      2,
      'cancelled 7\nfailure 8',
      NO_RUNNER,
      'main-failures.yml',
    ],
    ['a job cancelled for another reason', 2, 'cancelled 7', 'Timed out.', 'main-failures.yml'],
    ['a last try no Mac took', 4, 'cancelled 7', NO_RUNNER, 'main-failures.yml'],
  ])('main is red after %s (attempt %i): asks once, for the right workflow', (...row) => {
    const [, attempt, ended, note, workflow] = row;
    const step = runAskingStep(MAIN_RED_JOB, 'ci', {
      GITHUB_RUN_ATTEMPT: String(attempt),
      JOBS: ended,
      NOTE: note,
    });
    expect(step.status).toBe(0);
    expect(step.stdout).toBe(`asked: workflow run ${workflow} --ref main -f run_id=42\n`);
  });

  it.each([
    ['release-dry-run', 'rerun', NO_RUNNER, true],
    ['release-dry-run', 'rerun', 'The run was canceled by @builder.', false],
    ['release', 'rerun', NO_RUNNER, true],
    ['release', 'rerun', 'The run was canceled by @builder.', false],
    ['ci', RERUN_DESKTOP_JOB, NO_RUNNER, true],
    ['ci', RERUN_DESKTOP_JOB, 'The run was canceled by @builder.', false],
  ])('%s: %s, when GitHub says "%s": %s', (workflow, name, note, reruns) => {
    const job = readWorkflow(`.github/workflows/${workflow}.yml`).jobs[name];
    // Such a job fails its run, so a condition on needs' "cancelled" or on cancelled() may never hold.
    expect(job?.if).toContain('always()');
    expect(job?.if).not.toContain('cancelled');
    const step = runAskingStep(name, workflow, { JOBS: '7', NOTE: note });
    expect(step.status).toBe(0);
    expect(step.stdout.includes('asked: workflow run ci-rerun.yml --ref main -f run_id=42')).toBe(
      reruns,
    );
  });

  it('runs the test report on pull requests only, after a failed shard too, without blocking', () => {
    const { jobs } = readWorkflow(CI);
    expect(jobs['test-report']?.needs).toEqual(['gate-test', 'gate-e2e', 'release-scope']);
    expect(jobs['test-report']?.if).toContain("github.event_name == 'pull_request'");
    // It must still report when a shard failed, and a chain of needs skips without !cancelled().
    expect(jobs['test-report']?.if).toContain('!cancelled()');
    expect(jobs['test-report-post']?.if).toContain('!cancelled()');
    expect(jobs['test-report']?.if).toContain("github.event.pull_request.state == 'open'");
    // 10db's checks summary reads every check, so a job must not conclude as failed: a job-level
    // continue-on-error keeps the run green, not necessarily the job's own check.
    // continue-on-error absorbs a step's own timeout, not the job's, so the steps time out first.
    for (const name of REPORT_JOBS) {
      expect(jobs[name]?.['continue-on-error']).toBeUndefined();
      const steps = jobs[name]?.steps ?? [];
      for (const step of steps) expect(step['continue-on-error']).toBe(true);
      const minutes = steps.map((step) => StepMinutes.parse(step['timeout-minutes']));
      const total = minutes.reduce((sum, value) => sum + value, 0);
      expect(total).toBeLessThan(jobs[name]?.['timeout-minutes'] ?? 0);
    }
  });

  it('never gives the write token to a job that runs code from the checkout', () => {
    const { jobs } = readWorkflow(CI);
    const writers = Object.entries(jobs).filter(
      ([, job]) => Permissions.parse(job.permissions ?? {})['pull-requests'] === 'write',
    );
    expect(writers.map(([name]) => name)).toEqual(['test-report-post']);
    const steps = jobs['test-report-post']?.steps ?? [];
    expect(steps.filter((step) => step.uses?.startsWith('actions/checkout'))).toEqual([]);
  });

  it('updates the comment the report starts with, and cannot fail a required shard', () => {
    const { jobs } = readWorkflow(CI);
    const post = jobs['test-report-post']?.steps?.find((step) => step.env?.['MARKER']);
    expect(post?.env?.['MARKER']).toBe(COMMENT_MARKER);
    const upload = jobs['gate-test']?.steps?.find((step) =>
      step.uses?.startsWith('actions/upload-artifact'),
    );
    expect(upload?.['continue-on-error']).toBe(true);
    expect(upload?.['timeout-minutes']).toBeGreaterThan(0);
    const steps = jobs['gate-test']?.steps ?? [];
    const gate = steps.findIndex((step) => step.run === 'bash scripts/gate.sh');
    expect(steps.findIndex((step) => step === upload)).toBeGreaterThan(gate);
    expect(jobs['gate-test']?.env?.['TENDB_TEST_TIMINGS']).toBe(upload?.with?.['path']);
  });

  it('runs every gate step in a required job, so splitting the gate drops none', () => {
    // Format and lint run in policy, and Rust in desktop on macOS: the Linux jobs have no Tauri
    // build libraries. A step added to gate.sh fails here until a job runs it.
    const all = /^ALL_STEPS=\(([^)]*)\)$/m.exec(readRepoFile('scripts/gate.sh'))?.[1]?.split(' ');
    const jobs = readWorkflow(CI).jobs;
    const inGateJobs = GATE_JOBS.flatMap((job) =>
      (jobs[job]?.env?.['GATE_STEPS'] ?? '').split(' ').filter(Boolean),
    );
    const runsIn = (job: string) => (jobs[job]?.steps ?? []).map((step) => step.run ?? '');
    expect(runsIn('policy')).toEqual(
      expect.arrayContaining(['pnpm -s format:check', 'pnpm -s lint']),
    );
    expect(runsIn('desktop')).toContain('make rust-check');
    // The Codex rule table skips itself without `codex`, so policy installs the release the daemon
    // pins and runs it.
    expect(runsIn('policy')).toContain(
      'pnpm exec vitest run --project repo tests/repo/src/codex-rules.test.ts',
    );
    const policyRuns = runsIn('policy').join('\n');
    expect(policyRuns).toContain('apps/daemon/src/environment/agent-pins.ts');
    expect(policyRuns).toContain('@openai/codex@');
    expect(policyRuns).toContain('codex --version');
    // A step that may fail without failing its job no longer blocks a merge. Uploading an artifact
    // checks nothing, so it alone may fail: the check before it has already failed the job or not.
    const checks = (job: string) =>
      (jobs[job]?.steps ?? []).filter((step) => !step.uses?.startsWith('actions/upload-artifact'));
    const lenient = [...GATE_JOBS, 'policy', 'desktop'].filter((job) =>
      [jobs[job], ...checks(job)].some((part) => part?.['continue-on-error']),
    );
    expect(lenient).toEqual([]);
    // Format and lint run even after an earlier policy step failed: a fix session reads every
    // failure at once, and a pull request gets two fixes.
    const policySteps = jobs['policy']?.steps ?? [];
    const independent = policySteps.filter((step) => step.if === '${{ !cancelled() }}');
    expect(independent.map((step) => step.run)).toEqual(['pnpm -s format:check', 'pnpm -s lint']);
    expect([...inGateJobs, 'format', 'lint', 'rust'].sort()).toEqual([...(all ?? [])].sort());
  });

  it('splits the tests into shards that together run every file, and reports each failure', () => {
    // Vitest runs shard i of n only when n is the shard count, so a shard left out of the matrix
    // would silently drop its files. fail-fast off keeps one failing shard from cancelling the
    // others, which would hide their failures from a fix session.
    const job = readWorkflow(CI).jobs['gate-test'];
    const shards = job?.strategy?.matrix?.shard ?? [];
    expect(job?.strategy?.['fail-fast']).toBe(false);
    expect(shards).toEqual(shards.map((_, index) => index + 1));
    expect(shards.length).toBeGreaterThan(1);
    expect(job?.env?.['GATE_TEST_ARGS']).toBe(
      '--shard=${{ matrix.shard }}/' + String(shards.length),
    );
    expect(workflowCheckNames(CI).filter((name) => name.startsWith('gate-test'))).toEqual(
      shards.map((shard) => `gate-test-${String(shard)}`),
    );
    // e2e splits by file group, one job per group. A count shard on top would drop half of each.
    const e2e = readWorkflow(CI).jobs['gate-e2e'];
    expect(e2e?.strategy?.matrix?.shard).toEqual([1, 2]);
    expect(e2e?.strategy?.['fail-fast']).toBe(false);
    expect(e2e?.env?.['E2E_FILE_GROUP']).toBe("${{ matrix.shard == 1 && 'first' || 'rest' }}");
    expect(e2e?.env?.['GATE_E2E_ARGS']).toBeUndefined();
  });

  it('runs e2e in the Playwright image of the locked Playwright version, pinned by digest', () => {
    // The image ships the browsers of one Playwright version with their system libraries, so the
    // job downloads neither, and its browsers are found only by that same version.
    const version = lockedPlaywrightVersion();
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    const tag = `v${version.replaceAll('.', '\\.')}-noble`;
    for (const job of CONTAINER_JOBS) {
      expect(containerOf(job).image).toMatch(
        new RegExp(`^mcr\\.microsoft\\.com/playwright:${tag}@sha256:[0-9a-f]{64}$`),
      );
    }
  });

  it('runs the test shards on the runner, with no image to pull', () => {
    // No unit test opens a browser, and pulling the Playwright image took most of a minute of
    // every shard. On the runner, its user owns the checkout and systemd reaps orphans.
    expect(readWorkflow(CI).jobs['gate-test']?.container).toBeUndefined();
  });

  it('runs e2e as the runner user, under an init that reaps orphaned processes', () => {
    // uid 1001 owns the checkout, and git refuses a repository another user owns; the tests'
    // isolated git config can't carry a safe.directory exception. Without an init, the job
    // container's PID 1 never reaps an orphaned process, which stays a zombie.
    for (const job of CONTAINER_JOBS) {
      expect(containerOf(job).options).toBe('--init --user 1001');
    }
  });

  it('bounds every job, so a stalled download fails in minutes instead of holding merges for hours', () => {
    // GitHub's default is 360 minutes.
    const unbounded = Object.entries(readWorkflow(CI).jobs).filter(([, job]) => {
      const minutes = job['timeout-minutes'];
      return minutes === undefined || minutes > 30;
    });
    expect(unbounded.map(([name]) => name)).toEqual([]);
  });

  it('runs on pull requests into main only, and never on a title edit, so earlier results stand', () => {
    // Each task's pull request goes to main and runs CI there, with no integration branch in
    // between (decisions/2026-11-02-merge-queue.md, which decisions/2026-11-02-main-has-no-merge-queue.md
    // amends only by dropping the queue rule). A title edit runs pr-title.yml alone: a gate job
    // skipped on edited would count as passing and replace an earlier red result.
    const parsed = readWorkflow(CI);
    expect(parsed.on['pull_request']).toEqual({
      branches: ['main'],
      types: ['opened', 'synchronize', 'reopened'],
    });
    const skipsOnEvent = Object.entries(parsed.jobs).filter(([, job]) =>
      (job.if ?? '').includes('github.event.action'),
    );
    expect(skipsOnEvent.map(([name]) => name)).toEqual([]);
  });

  it('keeps every pull request event out of the concurrency group of a push to main', () => {
    // An edit to a merged pull request runs with main's ref. Grouped by ref, that run cancels main's
    // own CI, as editing #541's description did. And every commit on main finishes its run: grouped by
    // ref, a newer push cancelled the one before, or the one waiting behind a running one.
    expect(readWorkflow(CI).concurrency).toEqual({
      group: 'ci-${{ github.event.pull_request.number || github.sha }}',
      'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
    });
  });

  it('runs on merge queue entries, where every required check must report', () => {
    // main has no merge queue (decisions/2026-11-02-main-has-no-merge-queue.md), so this trigger is
    // inert until a queue returns. It is kept on purpose: a queue tests each pull request
    // combined with those ahead of it, and waits for the required checks on a
    // gh-readonly-queue/main/... branch, so a check that doesn't run on merge_group never reports
    // and the entry times out.
    const parsed = readWorkflow(CI);
    expect(parsed.on['merge_group']).toEqual({ types: ['checks_requested'] });
    // No required job may be limited to other events, except dependency-review (next test). desktop
    // has an `if` too, but on desktop-scope's answer from the files, never on the event. The report
    // jobs and the jobs that ask for a rerun are required by no ruleset.
    const unrequired = [...REPORT_JOBS, MAIN_RED_JOB, RERUN_DESKTOP_JOB];
    const limited = Object.entries(parsed.jobs)
      .filter(([name, job]) => job.if !== undefined && !unrequired.includes(name))
      .map(([name]) => name);
    expect(limited).toEqual([...GATE_JOBS, 'desktop', 'dependency-review']);
  });

  it('skips desktop by the files of the change alone, never by the event kind', () => {
    // A skipped required check counts as passing, so skipping on an `edited` event would replace an
    // earlier red desktop result for the same commit. desktop-scope decides from the pull request's
    // files, so a title edit decides as the last push did (see the note at the top of ci.yml).
    const { jobs } = readWorkflow(CI);
    expect(jobs['desktop']?.needs).toEqual(['desktop-scope', 'release-scope']);
    // !cancelled() lets desktop run when desktop-scope failed, where a plain `if` would skip it
    // with its need; only an explicit 'false' skips.
    expect(jobs['desktop']?.if).toBe(
      "${{ !cancelled() && needs.desktop-scope.outputs.desktop != 'false' && needs.release-scope.outputs.release_only != 'true' }}",
    );
    expect(jobs['desktop']?.['runs-on']).toBe('macos-15');
    const scope = jobs['desktop-scope'];
    expect(scope?.['runs-on']).toBe('ubuntu-24.04');
    expect(scope?.if).toBeUndefined();
    expect(JSON.stringify(scope)).not.toContain('github.event.action');
    expect(scope?.outputs).toEqual({ desktop: '${{ steps.scope.outputs.desktop }}' });
    const step = scope?.steps?.find((candidate) => candidate.id === 'scope');
    expect(step?.run).toBe('node scripts/desktop-scope.mjs');
    expect(step?.env).toEqual({
      EVENT_NAME: '${{ github.event_name }}',
      REPOSITORY: '${{ github.repository }}',
      PR_NUMBER: '${{ github.event.pull_request.number }}',
      BEFORE: '${{ github.event.before }}',
      AFTER: '${{ github.event.after }}',
      GH_TOKEN: '${{ github.token }}',
    });
    expect(scope?.permissions).toEqual({ contents: 'read', 'pull-requests': 'read' });
  });

  it('skips dependency-review off pull_request, which a merge queue would count as passing', () => {
    // Inert while main has no queue (see above). The action diffs a pull request's base and head and
    // has no pull request on a queue entry. A job skipped by its `if` reports as skipped, and a
    // required check that is skipped counts as passing; dependency-review already ran on the pull
    // request itself.
    expect(readWorkflow(CI).jobs['dependency-review']?.if).toBe(
      "github.event_name == 'pull_request'",
    );
  });

  it('has policy diff the queue entry against its base, and leave the PR title to pr-title.yml', () => {
    const steps = readWorkflow(CI).jobs['policy']?.steps ?? [];
    const policy = steps.find((step) => step.run?.includes('scripts/policy.sh'));
    expect(policy?.env?.['BASE_SHA']).toBe(
      '${{ github.event.merge_group.base_sha || github.event.pull_request.base.sha || github.event.before }}',
    );
    expect(policy?.env?.['HEAD_SHA']).toBe(
      '${{ github.event.merge_group.head_sha || github.event.pull_request.head.sha || github.sha }}',
    );
    expect(steps.filter((step) => step.run?.includes('commitlint'))).toEqual([]);
  });

  it('does not apply the ruleset from a workflow: make github-settings does, by hand', () => {
    for (const path of workflowPaths()) {
      expect(readRepoFile(path), path).not.toMatch(/github-settings|\/rulesets/);
    }
  });

  it('installs every mise tool the gate tests spawn, so the required test checks can run them', () => {
    // The gate runs the whole tests/repo project: the hook and policy tests call gitleaks,
    // actionlint and zizmor. mise-action creates shims only for installed tools, so a missing one
    // exits 127 on the runner. Rust runs in the desktop job and cargo-deny runs in
    // its own job; every other pinned tool belongs here.
    const notNeeded = new Set(['rust', 'cargo-deny']);
    const pinned = [...readRepoFile('mise.toml').matchAll(/^([\w-]+) = /gm)]
      .map((match) => match[1] ?? '')
      .filter(
        (name) =>
          !['min_version', 'lockfile', 'lockfile_platforms'].includes(name) && !notNeeded.has(name),
      );
    const miseStep = readWorkflow(CI).jobs['gate-test']?.steps?.find((step) =>
      step.uses?.startsWith('jdx/mise-action@'),
    );
    const installArgs = miseStep?.with?.['install_args'];
    const installed = typeof installArgs === 'string' ? installArgs.split(/\s+/) : [];
    expect(installed.sort()).toEqual(pinned.sort());
  });

  it('installs with a frozen lockfile, then runs the gate, downloading no browser or system package', () => {
    for (const job of GATE_JOBS) {
      const runs = (readWorkflow(CI).jobs[job]?.steps ?? []).map((step) => step.run ?? '');
      const install = runs.indexOf('pnpm install --frozen-lockfile');
      expect(install).toBeGreaterThanOrEqual(0);
      expect(runs[install + 1]).toBe('bash scripts/gate.sh');
      expect(runs.filter((run) => /playwright install|\bapt(-get)?\b/.test(run))).toEqual([]);
    }
  });
});

const PR_TITLE = '.github/workflows/pr-title.yml';

describe('PR title workflow', () => {
  it('has the one required check pr-title, which a title edit starts on every pull request into main', () => {
    // Squash merge makes the title the commit on main, so each new head and each edit lints the
    // current title; synchronize gives every head the required check.
    expect(workflowJobNames(PR_TITLE)).toEqual(['pr-title']);
    const parsed = readWorkflow(PR_TITLE);
    expect(parsed.on['pull_request']).toEqual({
      branches: ['main'],
      types: ['opened', 'synchronize', 'reopened', 'edited'],
    });
    expect(parsed.concurrency).toEqual({
      group: 'pr-title-${{ github.event.pull_request.number || github.ref }}',
      'cancel-in-progress': true,
    });
  });

  it('lints the title through an env var, never inside the script', () => {
    // An expression in `run:` would be spliced into the shell, so a crafted title could run code.
    const steps = readWorkflow(PR_TITLE).jobs['pr-title']?.steps ?? [];
    const lint = steps.filter((step) => step.run?.includes('commitlint'));
    expect(lint).toHaveLength(1);
    expect(lint[0]?.run).toBe(`printf '%s\\n' "$PR_TITLE" | pnpm exec commitlint`);
    expect(lint[0]?.env).toEqual({ PR_TITLE: '${{ github.event.pull_request.title }}' });
    // The unit-test budget reads the body the same way, so an edited body reruns it.
    const budget = steps.filter((step) => step.run === 'node scripts/test-budget.mjs');
    expect(budget).toHaveLength(1);
    expect(budget[0]?.env).toEqual({ PR_BODY: '${{ github.event.pull_request.body }}' });
  });

  it('reports on merge queue entries as skipped, as dependency-review does', () => {
    // Inert while main has no queue (decisions/2026-11-02-main-has-no-merge-queue.md). A queue entry
    // has no title; a required check skipped by its `if` counts as passing.
    const parsed = readWorkflow(PR_TITLE);
    expect(parsed.on['merge_group']).toEqual({ types: ['checks_requested'] });
    expect(parsed.jobs['pr-title']?.if).toBe("github.event_name == 'pull_request'");
  });

  it('is the only workflow a title edit starts, so no earlier gate result is replaced', () => {
    // A job skipped or rerun on edited would report again on the head commit and could turn an
    // earlier red required check green.
    const editedTriggered = workflowPaths().filter((path) => {
      const trigger = readWorkflow(path).on['pull_request'];
      const parsed = z
        .object({ types: z.array(z.string()).optional() })
        .nullable()
        .safeParse(trigger);
      // A pull_request with no types runs on opened, synchronize and reopened only.
      return parsed.success && (parsed.data?.types ?? []).includes('edited');
    });
    expect(editedTriggered).toEqual([PR_TITLE]);
    expect(workflowJobNames(PR_TITLE)).toEqual(['pr-title']);
  });

  it('names the pr-title check in one workflow only, so the required check is unambiguous', () => {
    const owners = workflowPaths().filter((path) => workflowCheckNames(path).includes('pr-title'));
    expect(owners).toEqual([PR_TITLE]);
  });
});

describe('CodeQL workflow', () => {
  it('runs on pushes to main and weekly, never on a pull request', () => {
    // Advisory and not a required check, and each run takes minutes; main and the weekly run cover it.
    const parsed = readWorkflow('.github/workflows/codeql.yml');
    expect(Object.keys(parsed.on)).toEqual(['push', 'schedule']);
    expect(parsed.on['push']).toEqual({ branches: ['main'] });
    const schedule = z
      .array(z.strictObject({ cron: z.string().min(1) }))
      .safeParse(parsed.on['schedule']);
    expect(schedule.success && schedule.data.length).toBe(1);
  });
});

describe('parseWorkflow', () => {
  const workflow = (job: string) =>
    `on:\n  push: {}\npermissions: {}\njobs:\n  gate:\n    runs-on: ubuntu-24.04\n${job}`;

  it('reads both container forms and keeps the keys it does not model', () => {
    const image = parseWorkflow(workflow('    container: node:26\n'), 'probe.yml');
    expect(image.jobs['gate']?.container).toBe('node:26');
    const mapping = parseWorkflow(
      workflow(
        '    timeout-minutes: 5\n    strategy:\n      matrix:\n        token: [x]\n    container:\n      image: node:26\n      options: --init\n      credentials:\n        password: ${{ secrets.P }}\n',
      ),
      'probe.yml',
    );
    const gate = mapping.jobs['gate'];
    expect(gate?.container).toEqual({
      image: 'node:26',
      options: '--init',
      credentials: { password: '${{ secrets.P }}' },
    });
    expect(gate?.['timeout-minutes']).toBe(5);
    // The secrets check reads the whole job as JSON, so an unmodeled key must survive the parse.
    expect(JSON.stringify(gate)).toContain('"strategy"');
  });
});

describe('workflowPaths', () => {
  it('finds both .yml and .yaml workflows, which GitHub runs alike', () => {
    const root = mkdtempSync(join(tmpdir(), '10db-workflows-'));
    try {
      mkdirSync(join(root, '.github/workflows'), { recursive: true });
      for (const name of ['a.yml', 'b.yaml', 'c.txt'])
        writeFileSync(join(root, '.github/workflows', name), '');
      expect(workflowPaths(root)).toEqual(['.github/workflows/a.yml', '.github/workflows/b.yaml']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe.each(workflowPaths())('%s is hardened', (path) => {
  const text = readRepoFile(path);
  const parsed = readWorkflow(path);
  const jobs = Object.entries(parsed.jobs);

  it('pins every action to a full commit SHA with a version comment', () => {
    const uses = text.split('\n').filter((line) => /^\s*(- )?uses:/.test(line));
    // The rerun only calls gh; an empty list anywhere else means this pattern stopped matching.
    if (path !== CI_RERUN) expect(uses.length).toBeGreaterThan(0);
    expect(
      uses.filter((line) => !/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(line)),
    ).toEqual([]);
  });

  it('grants nothing at the top level and declares permissions on every job', () => {
    expect(parsed.permissions).toEqual({});
    expect(jobs.filter(([, job]) => job.permissions === undefined).map(([name]) => name)).toEqual(
      [],
    );
  });

  it('never persists checkout credentials', () => {
    const checkouts = jobs
      .flatMap(([, job]) => job.steps ?? [])
      .filter((s) => s.uses?.startsWith('actions/checkout@'));
    expect(checkouts.filter((s) => s.with?.['persist-credentials'] !== false)).toEqual([]);
  });

  it('has no pull_request_target trigger and no paths filters', () => {
    expect(Object.keys(parsed.on)).not.toContain('pull_request_target');
    expect(text).not.toMatch(/^\s+paths(-ignore)?:/m);
  });

  it('reads secrets only in jobs bound to an environment', () => {
    const leaky = jobs.filter(
      ([, job]) => /\bsecrets\b/.test(JSON.stringify(job)) && job.environment === undefined,
    );
    expect(leaky.map(([name]) => name)).toEqual([]);
  });
});

describe('Renovate notices workflow', () => {
  const { jobs } = readWorkflow('.github/workflows/renovate-notices.yml');

  it('commits with the release bot in a job that runs nothing from the branch', () => {
    // The branch brings packages nobody has reviewed: code of theirs beside the bot's token could
    // push anything to any branch but main.
    const actionsOf = (name: string) =>
      stepsOf(jobs[name]).flatMap(({ uses }) => (uses === undefined ? [] : [uses.split('@')[0]]));
    const holders = Object.keys(jobs).filter((name) =>
      JSON.stringify(jobs[name]).includes('secrets.'),
    );
    expect(holders).toEqual(['commit']);
    expect(actionsOf('commit')).toEqual([
      'actions/download-artifact',
      'actions/create-github-app-token',
    ]);
    const commands = stepsOf(jobs['commit']).map(({ run }) => run ?? '');
    expect(commands.join('\n')).not.toMatch(
      /\b(pnpm|npm|npx|node|mise|cargo|curl|git (clone|fetch))\b/,
    );
    // The job that does run them can only read, and runs none of their install scripts.
    expect(jobs['write']?.permissions).toEqual({ contents: 'read' });
    const installs = stepsOf(jobs['write']).filter(({ run }) => run?.startsWith('pnpm install'));
    expect(installs.map(({ run }) => run?.includes('--ignore-scripts'))).toEqual([true]);
    expect(actionsOf('ask')).toEqual([]);
  });
});

describe('the Apple signing secrets', () => {
  const signing = ['release.yml', 'release-dry-run.yml'].map((file) => {
    const { jobs } = readWorkflow(`.github/workflows/${file}`);
    return { file, jobs, holders: holdersOf(jobs) };
  });

  it('reach only a job that installs nothing and runs no code from the build', () => {
    // A build runs every dependency's scripts; beside the certificate, one of them could take it.
    for (const { file, jobs, holders } of signing) {
      expect({ file, holders }).toEqual({ file, holders: ['sign'] });
      const steps = jobs['sign']?.steps ?? [];
      const actions = steps.flatMap(({ uses }) => (uses === undefined ? [] : [uses.split('@')[0]]));
      expect(
        actions.filter((name) => !/^actions\/(checkout|(down|up)load-artifact)$/.test(name ?? '')),
      ).toEqual([]);
      const commands = steps.map(({ run }) => run ?? '').join('\n');
      expect(commands).not.toMatch(/\b(pnpm|npm|npx|node|mise|cargo|brew|curl)\b/);
      // The signed app is code from the build, and a runner holds its job's secrets in memory.
      expect(commands).not.toContain('check-launch.sh');
    }
  });

  it('publish a release under the names installed apps ask for', () => {
    const publish = readWorkflow('.github/workflows/release.yml').jobs['publish'];
    const uploads = publish?.steps?.map((step) => step.run ?? '').join('\n') ?? '';
    const installer = readRepoFile('scripts/release/install-app.sh');
    for (const name of ['10db.dmg', 'SHA256SUMS', 'release.json']) {
      expect(uploads).toContain(`dist/release/${name}`);
      expect(installer).toMatch(new RegExp(`release_file "?(latest/)?download/(\\$tag/)?${name}`));
    }
    expect(readRepoFile('scripts/release/sign-macos.sh')).toContain('name=10db\n');
    expect(readRepoFile('apps/daemon/src/self-update/published-release.ts')).toContain(
      '/releases/latest/download/release.json',
    );
  });

  it('publish nothing unless a release tag was pushed and the signed app started', () => {
    const jobs = signing.find(({ file }) => file === 'release.yml')?.jobs;
    const publish = jobs?.['publish'];
    expect(JSON.stringify(jobs?.['check']?.steps)).toContain('check-launch.sh');
    expect(jobs?.['check']?.environment).toBeUndefined();
    expect(publish?.if).toBe("github.event_name == 'push'");
    expect(publish?.needs).toBe('check');
  });
});

/** The jobs that name an Apple secret anywhere. */
function holdersOf(jobs: Record<string, unknown>): string[] {
  return Object.keys(jobs).filter((name) => JSON.stringify(jobs[name]).includes('secrets.APPLE_'));
}

describe('scripts/policy.sh', () => {
  let repo: ThrowawayRepo;
  let base: string;
  const policy = (...args: string[]) =>
    spawnSync('/bin/bash', [resolve(repoRoot, 'scripts/policy.sh'), ...args], {
      cwd: repo.dir,
      encoding: 'utf8',
      env: repo.env,
    });

  beforeEach(() => {
    repo = createThrowawayRepo('10db-policy');
    repo.stage('README.md', '# probe\n');
    repo.stage('.github/workflows/probe.yml', PROBE_WORKFLOW);
    repo.commit('chore(repo): init');
    base = repo.gitOutput('rev-parse', 'HEAD');
  });

  afterEach(() => {
    repo.remove();
  });

  // gitleaks can't scan in a sandbox where git is Apple's shim; see SANDBOXED.
  it.skipIf(SANDBOXED)(
    'fails on a secret committed inside the range, with gitleaks reporting it',
    () => {
      const { token, body } = fakeGithubToken();
      repo.stage('config.ts', `export const token = '${token}';\n`);
      repo.commit('feat(repo): add config');
      const result = policy(base, repo.gitOutput('rev-parse', 'HEAD'));
      const output = `${result.stdout}${result.stderr}`;
      expect(result.status).not.toBe(0);
      // gitleaks' own finding text, so a missing gitleaks (a non-zero exit too) can't pass this.
      expect(output).toContain('leaks found: 1');
      expect(output).not.toContain(body);
    },
  );

  it('passes a clean range through gitleaks, hygiene and the workflow linters', () => {
    repo.stage('notes.md', 'nothing secret here\n');
    repo.commit('docs(repo): add notes');
    const result = policy(base, repo.gitOutput('rev-parse', 'HEAD'));
    expect(`${result.stdout}${result.stderr}`).toContain('no leaks found');
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split('\n').at(-1)).toBe('POLICY PASS');
  });

  it('ignores files the base branch deleted after the branch point', () => {
    // A pull request is checked out as the merge of its head into the base. A file that the base
    // deleted since the branch point is absent from that checkout, and a two-dot diff would still
    // list it as added by the head.
    repo.git('checkout', '-q', '-b', 'main');
    repo.git('rm', '-q', 'README.md');
    repo.commit('chore(repo): drop the readme');
    const movedBase = repo.gitOutput('rev-parse', 'HEAD');
    repo.git('checkout', '-q', 'feat/x');
    repo.stage('notes.md', 'nothing secret here\n');
    repo.commit('docs(repo): add notes');
    const head = repo.gitOutput('rev-parse', 'HEAD');
    repo.git('checkout', '-q', 'main');
    repo.git('merge', '-q', '--no-ff', '-m', 'chore(repo): merge', 'feat/x');
    const result = policy(movedBase, head);
    expect(`${result.stdout}${result.stderr}`).not.toContain('README.md');
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split('\n').at(-1)).toBe('POLICY PASS');
  });

  it('fails instead of scanning nothing when the base commit is missing', () => {
    const result = policy('f'.repeat(40), base);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('unknown base commit');
  });
});
