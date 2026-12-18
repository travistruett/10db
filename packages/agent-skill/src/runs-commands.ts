import { implementationReportFor, planOf } from '@10db/contracts';
import { z } from 'zod';
import {
  BatchView,
  ImplementationRunView,
  ReviewedRunView,
  ReviewNoteRunView,
  WaitRunView,
  WorkstreamView,
} from './api-views';
import { isOption } from './command-arguments';
import { usageOf } from './command-specs';
import { workstreamId, type CommandDeps } from './commands';
import { AppUnreachableError, TendbError } from './errors';
import { clean } from './local-paths';
import { machineOf, readHolds } from './machine-status';
import { onlyProjectByRef } from './project-ref';
import { latestReview, REVIEW_LIMITS, reviewOf } from './run-review';
import { send, sentUnread } from './sent-action';

const GB = 1024 ** 3;

async function call<S extends z.ZodType>(
  deps: CommandDeps,
  method: string,
  path: string,
  schema: S,
  body?: unknown,
): Promise<z.output<S>> {
  const parsed = schema.safeParse(await deps.api(method, path, body));
  if (!parsed.success) {
    throw new TendbError(
      `${method} ${path} answered something this skill doesn't understand: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A run's place in its steps: the list leaves steps out, so only the number is known there. */
function stepText(run: WorkstreamView): string {
  const number = run.stepIndex + 1;
  const step = run.steps[run.stepIndex];
  return step
    ? `${step.role} ${String(number)}/${String(run.steps.length)}`
    : `step ${String(number)}`;
}

const WORKSTREAMS_USAGE = usageOf('workstreams');

/** Prints runs, one tab-separated line each. Reads only. */
export async function workstreamsCommand(
  args: readonly string[],
  deps: CommandDeps,
): Promise<void> {
  let projectRef: string | undefined;
  let all = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const value = args[i + 1];
    if (arg === '--all' && !all) all = true;
    else if (arg === '--project' && projectRef === undefined && value && !isOption(value)) {
      projectRef = value;
      i += 1;
    } else throw new TendbError(`usage: ${WORKSTREAMS_USAGE}`);
  }
  const project = projectRef === undefined ? null : await onlyProjectByRef(deps, projectRef);
  // Active runs by default; --all adds the run list's finished ones, in its own window.
  const runs = await call(
    deps,
    'GET',
    all ? '/workstreams?active=false' : '/workstreams',
    z.array(WorkstreamView),
  );
  // The route has no project filter and the server already windows the list, so the filter is applied here.
  const shown = project === null ? runs : runs.filter((r) => r.projectId === project.id);
  if (shown.length === 0) deps.out('No active runs.');
  for (const r of shown) {
    deps.out(
      [
        r.id,
        r.state,
        r.taskId,
        r.batchId ?? '-',
        stepText(r),
        r.failureKind ?? '-',
        oneLine(r.taskTitle),
      ].join('\t'),
    );
  }
}

/** What both forms of `workstream` say of which run and step they read. */
function identityOf(run: WorkstreamView) {
  const step = run.steps[run.stepIndex];
  return {
    id: run.id,
    state: run.state,
    task: { id: run.taskId, title: run.taskTitle },
    projectId: run.projectId,
    batchId: run.batchId,
    attempt: run.attempt,
    step: {
      number: run.stepIndex + 1,
      of: run.steps.length,
      role: step?.role ?? null,
      status: step?.status ?? null,
    },
  };
}

const UNREADABLE_RUN =
  'The 10db app answered the run in a form this skill does not read, so nothing is printed.';

/** Refuses a reply about a run other than the one asked for, in words that name neither. */
function refuseOtherRun(run: { readonly id: string }, id: string): void {
  if (run.id !== id)
    throw new TendbError(
      '10db answered with another run than the one asked for; nothing is printed.',
    );
}

/** Fixed words for each way the app can turn a run read down: a server's words are never shown. */
function runRefusal(e: TendbError): TendbError {
  if (e instanceof AppUnreachableError) return e;
  switch (e.status) {
    case 401:
      return e;
    case 404:
      return new TendbError('No run has that ID.', 404);
    case 409:
      return new TendbError(
        "This 10db-task skill isn't the one this 10db app ships. Restart 10db to update it.",
        409,
      );
    case null:
      return new TendbError(UNREADABLE_RUN);
    default:
      return new TendbError('The 10db app could not answer the run read.', e.status);
  }
}

/**
 * The one read behind a view with its own format: the run asked for, parsed whole, or an error in fixed
 * words that carries nothing of the reply.
 */
async function readRun<S extends z.ZodType<{ readonly id: string }>>(
  deps: CommandDeps,
  id: string,
  view: S,
): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await deps.api('GET', `/workstreams/${id}`);
  } catch (e) {
    if (e instanceof TendbError) throw runRefusal(e);
    throw e;
  }
  const parsed = view.safeParse(raw);
  if (!parsed.success) throw new TendbError(UNREADABLE_RUN);
  refuseOtherRun(parsed.data, id);
  return parsed.data;
}

/**
 * Prints what one run recorded it waits for, as versioned JSON: IDs, state, the queue's wait, the pause and
 * the notice, each as recorded and none worked out from another.
 */
async function printWait(deps: CommandDeps, id: string): Promise<void> {
  const run = await readRun(deps, id, WaitRunView);
  const { wait, notice } = run;
  deps.out(
    JSON.stringify(
      {
        format: 1,
        workstreamId: run.id,
        projectId: run.projectId,
        taskId: run.taskId,
        batchId: run.batchId,
        state: run.state,
        wait: wait === null ? null : { ...wait, line: clean(wait.line) },
        pausedUntil: run.pausedUntil,
        notice: notice === null ? null : { tone: notice.tone, line: clean(notice.line) },
      },
      null,
      2,
    ),
  );
}

/**
 * Prints a run's latest implementation report as versioned JSON, or null when it records none. Which report
 * that is and whether it is current are contracts' `implementationReportFor`, what a run's own later steps
 * are handed. A plan or a verdict is never read as a report: `hasPlan` only says contracts' `planOf` finds a
 * plan, none of whose text is printed. The summary is a model's words: it is passed on with this machine's
 * paths left out and never read for its meaning.
 */
async function printImplementation(deps: CommandDeps, id: string): Promise<void> {
  const run = await readRun(deps, id, ImplementationRunView);
  const report = implementationReportFor(run.steps, run.steps.length);
  deps.out(
    JSON.stringify(
      {
        format: 1,
        workstreamId: run.id,
        projectId: run.projectId,
        taskId: run.taskId,
        batchId: run.batchId,
        state: run.state,
        hasPlan: planOf(run.steps) !== null,
        report:
          report === null
            ? null
            : {
                summary: clean(report.summary),
                at: report.at,
                attempt: report.attempt,
                current: report.current,
              },
      },
      null,
      2,
    ),
  );
}

/**
 * Prints the summary of the review `--review` picks, with its step, standing, verdict, time and head, as
 * versioned JSON, or null when the run records no verdict. It is the one view that prints a reviewer's words:
 * they are passed on with this machine's paths left out and never read for their meaning.
 */
async function printReviewNote(deps: CommandDeps, id: string): Promise<void> {
  const run = await readRun(deps, id, ReviewNoteRunView);
  const review = latestReview(run);
  deps.out(
    JSON.stringify(
      {
        format: 1,
        workstreamId: run.id,
        projectId: run.projectId,
        taskId: run.taskId,
        batchId: run.batchId,
        state: run.state,
        review:
          review === null
            ? null
            : {
                step: review.step,
                standing: review.standing,
                verdict: review.result.verdict,
                recordedAt: review.result.at,
                head: review.result.head ?? null,
                summary: clean(review.result.summary),
              },
      },
      null,
      2,
    ),
  );
}

/** The flags of `workstream` that print a versioned form of their own, and what prints each. */
const FORMATS: ReadonlyMap<string, (deps: CommandDeps, id: string) => Promise<void>> = new Map([
  ['--wait', printWait],
  ['--implementation', printImplementation],
  ['--review-note', printReviewNote],
]);

/**
 * Prints one run: its state, step, last failure and what it waits for; with --review its latest review,
 * with --review-note that review's summary, with --wait its recorded wait, or with --implementation its
 * latest implementation report. Reads only, refuses a line it would not read as typed before it calls the
 * app, and prints nothing of a reply about another run.
 */
export async function workstreamCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const usage = usageOf('workstream');
  const [raw, flag, ...extra] = args;
  const print = flag === undefined ? undefined : FORMATS.get(flag);
  if ((flag !== undefined && flag !== '--review' && print === undefined) || extra.length > 0)
    throw new TendbError(`usage: ${usage}`);
  const id = workstreamId(raw, usage);
  if (print) {
    await print(deps, id);
    return;
  }
  const path = `/workstreams/${id}`;
  if (flag === '--review') {
    const run = await call(deps, 'GET', path, ReviewedRunView);
    refuseOtherRun(run, id);
    const { task, ...identity } = identityOf(run);
    deps.out(
      JSON.stringify(
        {
          limits: REVIEW_LIMITS,
          workstream: { ...identity, task: { id: task.id, title: clean(task.title) } },
          review: reviewOf(run),
        },
        null,
        2,
      ),
    );
    return;
  }
  const run = await call(deps, 'GET', path, WorkstreamView);
  refuseOtherRun(run, id);
  deps.out(
    JSON.stringify(
      {
        ...identityOf(run),
        failure:
          run.failureKind === null && run.failureReason === null
            ? null
            : { kind: run.failureKind, reason: run.failureReason },
        waiting: run.wait?.line ?? null,
        notice: run.notice?.line ?? null,
        pausedUntil: run.pausedUntil,
        lastActivityAt: run.lastActivityAt,
      },
      null,
      2,
    ),
  );
}

/** Prints a project's batches, one tab-separated line each, with their notices under them. Reads only. */
export async function batchesCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [ref, ...extra] = args;
  if (!ref || isOption(ref) || extra.length > 0)
    throw new TendbError(`usage: ${usageOf('batches')}`);
  const project = await onlyProjectByRef(deps, ref);
  const batches = await call(deps, 'GET', `/projects/${project.id}/batches`, z.array(BatchView));
  if (batches.length === 0) deps.out(`${project.name} has no batches in view.`);
  for (const b of batches) {
    deps.out(
      [
        b.id,
        b.state,
        oneLine(b.title),
        b.branch ?? '-',
        b.prUrl ?? '-',
        b.failure ?? b.ciStopped ?? '-',
      ].join('\t'),
    );
    for (const notice of b.notices) deps.out(`  notice: ${oneLine(notice.line)}`);
  }
}

/** Retries a failed run, as the window's Retry does; the note says what changed. */
export async function retryCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [raw, ...note] = args;
  const id = workstreamId(raw, usageOf('retry'));
  const run = await send(
    deps,
    'POST',
    `/workstreams/${id}/retry`,
    WorkstreamView,
    note.length > 0 ? { note: note.join(' ') } : undefined,
  );
  if (run === undefined) return sentUnread(deps, `retry ${id}`, `run workstream ${id}`);
  deps.out(`Retried ${run.id} for ${run.taskId} "${run.taskTitle}" (${run.state}).`);
}

const orUnknown = (count: number | null): string => (count === null ? 'unknown' : String(count));

const gb = (bytes: number | null): string =>
  bytes === null ? 'unknown' : `${(bytes / GB).toFixed(1)} GB`;

/** Prints what holds new work and the readings behind it, as lines or with --json. Reads only. */
export async function statusCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  if (args.length > 1 || (args[0] !== undefined && args[0] !== '--json'))
    throw new TendbError(`usage: ${usageOf('status')}`);
  const machine = machineOf(await readHolds(deps));
  if (args[0] === '--json') {
    deps.out(JSON.stringify(machine, null, 2));
    return;
  }
  const { holding, holds, notices, lanes, disk, load } = machine;
  deps.out(`Holding new work: ${holding === null ? 'unknown' : holding ? 'yes' : 'no'}`);
  for (const h of holds) {
    const fields = ['hold', h.name, oneLine(h.line)];
    if (h.busiest.length > 0) fields.push(`busiest: ${h.busiest.join(', ')}`);
    deps.out(fields.join('\t'));
  }
  if (holding === false) deps.out('Nothing is holding new work.');
  for (const notice of notices) deps.out(`notice\t${notice.name}\t${oneLine(notice.line)}`);
  deps.out(`lanes\t${orUnknown(lanes.running)}/${orUnknown(lanes.cap)}`);
  deps.out(`disk\t${gb(disk.freeBytes)} free, floor ${gb(disk.floorBytes)}`);
  deps.out(`load\t${load === null ? 'unknown' : `${String(load.timesLimit)}x the limit`}`);
}
