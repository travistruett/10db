/**
 * Which failed check runs of one head a later run of the same check has since passed. Only what the
 * builder reads leaves them out; a decision reads every run GitHub lists. A run is left out only on
 * proof, so anything missing or ambiguous keeps the failure.
 */
import { z } from 'zod';

const NamedRun = z.object({ __typename: z.literal('CheckRun'), name: z.string() });

/** A check run with all that says which check it ran, and when. Another app's check has no workflow. */
const IdentifiedRun = z.object({
  status: z.string(),
  conclusion: z.string().nullish(),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullish(),
  checkSuite: z.object({
    workflowRun: z.object({
      id: z.string().min(1),
      event: z.string().min(1),
      workflow: z.object({ id: z.string().min(1) }),
    }),
  }),
});

interface Run {
  /** Where it is in the nodes. */
  readonly index: number;
  readonly runId: string;
  readonly startedAt: number;
  /** Null until it has completed. */
  readonly completedAt: number | null;
  readonly conclusion: string;
}

/**
 * Whether `later`, the other runs of a check that started no earlier than `failed`, prove it passed
 * since: each started after `failed` ended and has passed or failed, and one of them passed.
 */
function passedSince(
  failed: Run & { completedAt: number },
  later: readonly Run[],
  failing: ReadonlySet<string>,
): boolean {
  return (
    later.every(
      (run) =>
        run.startedAt > failed.completedAt &&
        run.completedAt !== null &&
        (run.conclusion === 'SUCCESS' || failing.has(run.conclusion)),
    ) && later.some((run) => run.conclusion === 'SUCCESS')
  );
}

/**
 * The indexes in `nodes`, a head's checks as the shared query answers them, of the runs whose
 * conclusion is one of `failing` and that a later run of the same workflow, event and name passed.
 * Commit statuses name no workflow, so they are neither left out nor count as a pass.
 */
export function supersededFailures(
  nodes: readonly unknown[],
  failing: ReadonlySet<string>,
): ReadonlySet<number> {
  /** Names with a run that can't be told apart, so no run of the name is left out. */
  const unclear = new Set<string>();
  const checks = new Map<string, { name: string; runs: Run[] }>();
  for (const [index, node] of nodes.entries()) {
    const named = NamedRun.safeParse(node);
    if (!named.success) continue;
    const { name } = named.data;
    const identified = IdentifiedRun.safeParse(node);
    if (!identified.success) {
      unclear.add(name);
      continue;
    }
    const { status, conclusion, startedAt, completedAt, checkSuite } = identified.data;
    const { id, event, workflow } = checkSuite.workflowRun;
    const key = JSON.stringify([workflow.id, event, name]);
    const check = checks.get(key) ?? { name, runs: [] };
    checks.set(key, check);
    check.runs.push({
      index,
      runId: id,
      startedAt: Date.parse(startedAt),
      completedAt:
        status === 'COMPLETED' && typeof completedAt === 'string' ? Date.parse(completedAt) : null,
      conclusion: conclusion ?? '',
    });
  }
  const superseded = new Set<number>();
  for (const { name, runs } of checks.values()) {
    // Two jobs of one run under one name, as a matrix can make, are not one check run again.
    if (unclear.has(name) || new Set(runs.map((run) => run.runId)).size !== runs.length) continue;
    for (const run of runs) {
      const { completedAt } = run;
      if (completedAt === null || !failing.has(run.conclusion)) continue;
      const later = runs.filter((other) => other !== run && other.startedAt >= run.startedAt);
      if (passedSince({ ...run, completedAt }, later, failing)) superseded.add(run.index);
    }
  }
  return superseded;
}
