import {
  TaskStatus,
  TaskFiledBy,
  type ProjectDto,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { CardTier } from '../inbox';
import {
  flakeRecordedAmong,
  getProject,
  getTask,
  iceboxColumnId,
  insertFollowUpTask,
  listTasks,
  moveTask,
  patchTask,
  startFlakeCount,
  addFlake,
  FollowUpOrigin,
  type WriteContext,
} from '@10db/db';
import type { GateResult } from '../verify';
import { postIn } from './context';
import { failureKey, failureReasons, readGateFailures, readStepLog } from './gate-failures';

/** A test that failed in a check and passed when 10db ran its file again. */
export interface FlakyTest {
  readonly file: string;
  /** Null when the whole file failed to run. */
  readonly name: string | null;
  /** The first line the log gave for the failure. */
  readonly failure: string;
  /** Whether the failure was the test hitting its timeout. */
  readonly timedOut: boolean;
}

/** What the one rerun of a failed check's failing test files made of it. */
export type FlakyOutcome =
  /** The failure isn't one only test files explain, so nothing was rerun. */
  | { readonly kind: 'none' }
  /** The rerun was stopped (shutdown) or never started: nothing to record. */
  | { readonly kind: 'stopped' }
  /** The rerun failed too, or timed out: the failure is real. */
  | { readonly kind: 'failed'; readonly rerun: GateResult }
  /** The rerun passed: these tests failed once and passed. */
  | { readonly kind: 'flaky'; readonly tests: readonly FlakyTest[]; readonly rerun: GateResult };

const TIMED_OUT = /timed out in \d+\s*ms/i;

/**
 * A test file path safe to put on a shell command line, inside the checkout: the log is written by
 * code a lane wrote, and the rerun command is made from it.
 */
const SAFE_PATH = /^(?!-)[\w@+.-]+(?:\/[\w@+.-]+)*$/;

function safeTestFile(file: string): boolean {
  return SAFE_PATH.test(file) && !file.split('/').some((part) => part === '..' || part === '.');
}

/**
 * The failing tests of a failed check, when test files alone explain it: every failing step the
 * output names has a log that names failing tests, and each test file has a path the rerun command can
 * carry. Null otherwise (a lint, typecheck or drift failure, a log 10db can't read, an odd path), and
 * then the failure is as it ever was.
 */
export async function failedTestsOf(checkout: string, output: string): Promise<FlakyTest[] | null> {
  const steps = await readGateFailures(checkout, output);
  if (steps.length === 0) return null;
  const found: FlakyTest[] = [];
  for (const step of steps) {
    if (step.tests.length === 0) return null;
    const log = await readStepLog(step);
    if (log === null) return null;
    const reasons = failureReasons(log);
    for (const test of step.tests) {
      if (!safeTestFile(test.file)) return null;
      const failure = reasons.get(failureKey(test)) ?? 'failed with no message in the log';
      found.push({ file: test.file, name: test.name, failure, timedOut: TIMED_OUT.test(failure) });
    }
  }
  return found;
}

/**
 * When a check fails only in tests (including ones that hit the test timeout), runs just the failing
 * test files once through `run` and says whether they pass. The caller decides what a pass means: the
 * step went on, with the flakes on its record. It reads the logs before the rerun, which overwrites
 * them. `run` answers null for a rerun that did not start.
 */
export async function rerunFlaky(input: {
  readonly checkout: string;
  /** The check's output: its `FAILED <step>` lines or summary line. */
  readonly output: string;
  readonly run: (command: string) => Promise<GateResult | null>;
}): Promise<FlakyOutcome> {
  const tests = await failedTestsOf(input.checkout, input.output);
  if (tests === null) return { kind: 'none' };
  const files = [...new Set(tests.map((t) => t.file))];
  const rerun = await input.run(`pnpm exec vitest run ${files.join(' ')}`);
  if (rerun === null || rerun.aborted) return { kind: 'stopped' };
  if (rerun.timedOut || rerun.exitCode !== 0) return { kind: 'failed', rerun };
  return { kind: 'flaky', tests, rerun };
}

function testLine(test: FlakyTest): string {
  const named = test.name === null ? test.file : `${test.file} > ${test.name}`;
  return `${named}: ${test.failure}`;
}

/** The step's record of the flakes: each test that failed once, its first failure, and that it then passed. */
export function flakeNote(tests: readonly FlakyTest[]): string {
  const timeouts = tests.filter((t) => t.timedOut).length;
  const why = timeouts > 0 ? ` (${String(timeouts)} hit the test timeout)` : '';
  const lines = tests.map((t) => `- ${testLine(t)}`).join('\n');
  return `The check failed, then passed when 10db ran just the failing test files again${why}, so the step went on. These tests failed once and passed on rerun:\n${lines}`;
}

/** The title of the task for a flaky test file; its open task is how a second flake finds it. */
export function flakyTitle(file: string): string {
  return `Fix flaky test file ${file}`;
}

function flakeEntries(tests: readonly FlakyTest[], source: TaskDto): string {
  return tests
    .map((t) => `- ${testLine(t)} (first failure, found while checking "${source.title}")`)
    .join('\n');
}

/** Heads each flake after a file's first in its task's description, which is how they are counted. */
const FLAKED_AGAIN = 'Flaked again';

/** How many checks the file has flaked in once the one being filed is added to `description`. */
function flakesWithThisOne(description: string): number {
  return description.split('\n').filter((line) => line.startsWith(FLAKED_AGAIN)).length + 2;
}

/** One notice when a file's count reaches the project's policy, which sets it aside until its fix closes. */
function noteQuarantine(ctx: WriteContext, project: ProjectDto, file: string, tasks: number): void {
  if (project.flakeQuarantineAfter !== tasks) return;
  postIn(ctx, project.id, {
    tier: CardTier.Notice,
    taskId: null,
    key: `quarantine:${project.id}:${file}`,
    tone: 'info',
    line: `${file} is set aside in 10db's checks`,
    body: `${String(tasks)} tasks' checks flaked in ${file}, which is the project's limit. While its "${flakyTitle(file)}" task is open, a check that fails only in set-aside files passes and says so. It stops when that task closes, and a run that changes the file, or that fixes it, still sees it fail.`,
  });
}

/**
 * Files one Icebox task per flaky test file, naming each test and its first failure, in the caller's
 * write. A file that already has an open task gets the new flakes and its count added to that task's
 * description instead of another task, and a task still in the Icebox moves out of it. `sourceId` is
 * the task whose check flaked. Answers the tasks that left the Icebox: the caller starts them once
 * the write has committed.
 */
export function fileFlakyTests(
  ctx: WriteContext,
  sourceId: TaskId,
  tests: readonly FlakyTest[],
): TaskId[] {
  const byFile = new Map<string, FlakyTest[]>();
  for (const test of tests) byFile.set(test.file, [...(byFile.get(test.file) ?? []), test]);
  const source = getTask(ctx.tx, sourceId);
  const open = listTasks(ctx.tx, source.projectId).filter((t) => t.status === TaskStatus.Open);
  // Only a task 10db keeps a flake record for is one of its own: a lane can file the same title.
  const recorded = flakeRecordedAmong(
    ctx.tx,
    open.map((t) => t.id),
  );
  const project = getProject(ctx.tx, source.projectId);
  const icebox = iceboxColumnId(ctx.tx, source.projectId);
  const leftIcebox: TaskId[] = [];
  for (const [file, flakes] of byFile) {
    const existing = open.find((t) => t.title === flakyTitle(file) && recorded.has(t.id));
    if (!existing) {
      const fields = {
        title: flakyTitle(file),
        description: `A test in ${file} failed in a check and passed when 10db ran the file again, so the check went on. Flaked once so far. First failure:\n${flakeEntries(flakes, source)}\n\n10db files one task per test file: a later flake of this file is added here while this task is open, and one that finds the task still in the Icebox moves it out and starts it.`,
        acceptanceCriteria: [`${file} passes on its first run, under load too, with no rerun`],
      };
      const filed = insertFollowUpTask(
        ctx,
        sourceId,
        fields,
        FollowUpOrigin.Found,
        TaskFiledBy.FlakyTest,
      );
      // The count a flake policy reads is kept here, never in the task's words, which a lane can write.
      startFlakeCount(ctx, {
        taskId: filed.id,
        projectId: source.projectId,
        file,
        sourceTaskId: sourceId,
      });
      noteQuarantine(ctx, project, file, 1);
      continue;
    }
    noteQuarantine(ctx, project, file, addFlake(ctx, existing.id, sourceId));
    const count = String(flakesWithThisOne(existing.description));
    patchTask(ctx, existing.id, {
      description: `${existing.description}\n\n${FLAKED_AGAIN} (${count} times so far):\n${flakeEntries(flakes, source)}`,
    });
    // A task anywhere else is where the builder or an earlier flake put it.
    if (icebox !== null && existing.boardColumnId === icebox) {
      moveTask(ctx, existing.id, { to: null, after: null, before: null });
      leftIcebox.push(existing.id);
    }
  }
  return leftIcebox;
}
