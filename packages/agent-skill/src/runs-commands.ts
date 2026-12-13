import { AdmissionHoldKind, StatusKind } from '@10db/contracts';
import { z } from 'zod';
import { AdmissionView, BatchView, StatusView, WorkstreamView } from './api-views';
import { workstreamId, type CommandDeps } from './commands';
import { TendbError } from './errors';
import { projectByRef } from './project-ref';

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

const WORKSTREAMS_USAGE = 'workstreams [--project <projectId|name>] [--all]';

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
  const project = projectRef === undefined ? null : await projectByRef(deps, projectRef);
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

/** Prints one run in full: its state, step, last failure and what it waits for. Reads only. */
export async function workstreamCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const id = workstreamId(args[0], 'workstream <workstreamId>');
  const run = await call(deps, 'GET', `/workstreams/${id}`, WorkstreamView);
  const step = run.steps[run.stepIndex];
  deps.out(
    JSON.stringify(
      {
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
  if (!ref) throw new TendbError('usage: batches <projectId|name>');
  const project = await projectByRef(deps, ref);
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
  const id = workstreamId(raw, 'retry <workstreamId> [note]');
  const run = await call(
    deps,
    'POST',
    `/workstreams/${id}/retry`,
    WorkstreamView,
    note.length > 0 ? { note: note.join(' ') } : undefined,
  );
  deps.out(`Retried ${run.id} for ${run.taskId} "${run.taskTitle}" (${run.state}).`);
}

/** What each hold's name is in the output: the admission kinds as they are, the status ones by what they wait on. */
const STATUS_HOLD_NAMES: Record<string, string> = {
  [StatusKind.UpdateHold]: 'drain',
  [StatusKind.ModelListWait]: 'models',
};

const gb = (bytes: number): string => (bytes / GB).toFixed(1);

/** What holds new work on this machine, for every project, with the readings behind it. */
export async function readHolds(deps: CommandDeps) {
  const status = await call(deps, 'GET', '/status', StatusView);
  const admission = await call(deps, 'GET', '/admission', AdmissionView);
  // An admission hold repeats in the status lines, so only the admission list says it.
  const others = status.lines.filter((l) => l.kind !== StatusKind.AdmissionHold);
  const loadBusiest =
    status.lines.find((l) => l.kind === StatusKind.AdmissionHold)?.busiest ??
    status.busy?.busiest ??
    [];
  const holds = [
    ...admission.holds.map((h) => ({
      name: h.kind,
      line: h.line,
      busiest: h.kind === AdmissionHoldKind.Load ? loadBusiest : [],
    })),
    ...others.map((l) => ({
      name: STATUS_HOLD_NAMES[l.kind] ?? l.kind,
      line: l.line,
      busiest: [] as string[],
    })),
  ];
  const holding = holds.length > 0 || status.busy?.holding === true;
  return { status, admission, holds, holding };
}

/** Prints what holds new work and the readings behind it. Reads only. */
export async function statusCommand(_args: readonly string[], deps: CommandDeps): Promise<void> {
  const { status, admission, holds, holding } = await readHolds(deps);
  deps.out(`Holding new work: ${holding ? 'yes' : 'no'}`);
  for (const h of holds) {
    const fields = ['hold', h.name, oneLine(h.line)];
    if (h.busiest.length > 0) fields.push(`busiest: ${h.busiest.join(', ')}`);
    deps.out(fields.join('\t'));
  }
  if (!holding) deps.out('Nothing is holding new work.');
  deps.out(`lanes\t${String(admission.lanesRunning)}/${String(admission.machineLaneCap)}`);
  const free = admission.freeBytes === null ? 'unknown' : `${gb(admission.freeBytes)} GB`;
  deps.out(`disk\t${free} free, floor ${gb(admission.diskFloorBytes)} GB`);
  if (status.busy) deps.out(`load\t${String(status.busy.level)}x the limit`);
}
