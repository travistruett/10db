import { z } from 'zod';
import { BatchView, ReviewedRunView, WorkstreamView } from './api-views';
import { usageOf } from './command-specs';
import { workstreamId, type CommandDeps } from './commands';
import { TendbError } from './errors';
import { clean } from './local-paths';
import { machineOf, readHolds } from './machine-status';
import { onlyProjectByRef } from './project-ref';
import { REVIEW_LIMITS, reviewOf } from './run-review';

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
    if (arg === '--all') all = true;
    else if (arg === '--project' && args[i + 1] !== undefined && !args[i + 1]?.startsWith('--')) {
      projectRef = args[i + 1];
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

/**
 * Prints one run: its state, step, last failure and what it waits for, or with --review its latest review.
 * Reads only, and refuses a line it would not read as typed before it calls the app.
 */
export async function workstreamCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const usage = usageOf('workstream');
  const [raw, flag, ...extra] = args;
  if ((flag !== undefined && flag !== '--review') || extra.length > 0)
    throw new TendbError(`usage: ${usage}`);
  const id = workstreamId(raw, usage);
  const path = `/workstreams/${id}`;
  if (flag !== undefined) {
    const run = await call(deps, 'GET', path, ReviewedRunView);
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
  const [ref] = args;
  if (!ref) throw new TendbError(`usage: ${usageOf('batches')}`);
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
  const run = await call(
    deps,
    'POST',
    `/workstreams/${id}/retry`,
    WorkstreamView,
    note.length > 0 ? { note: note.join(' ') } : undefined,
  );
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
