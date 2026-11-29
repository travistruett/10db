import type { WorkstreamId, WorkstreamStep, WorkstreamSummaryDto } from '@10db/contracts';
import { useQueries } from '@tanstack/react-query';
import { workstreamQuery } from './queries';
import { useDaemon } from './provider';

/** A run from the list with its steps, once they are read: until then it has none. */
export type RunWithSteps = WorkstreamSummaryDto & { readonly steps: readonly WorkstreamStep[] };

/** The steps read so far, by run. A run whose read has not come back is missing. */
export type RunSteps = ReadonlyMap<WorkstreamId, readonly WorkstreamStep[]>;

const NO_STEPS: readonly WorkstreamStep[] = [];

/**
 * Reads the steps of the given runs, one read of the run each (the run list leaves steps out). Only pass the
 * runs a view says something from the steps of: a read is made for each.
 */
export function useRunSteps(runs: readonly Pick<WorkstreamSummaryDto, 'id'>[]): RunSteps {
  const { client } = useDaemon();
  const reads = useQueries({ queries: runs.map((run) => workstreamQuery(client, run.id)) });
  const steps = new Map<WorkstreamId, readonly WorkstreamStep[]>();
  runs.forEach((run, i) => {
    const read = reads[i]?.data;
    if (read !== undefined) steps.set(run.id, read.steps);
  });
  return steps;
}

/** The run with the steps read for it; a run not read yet has none, and its lines say what they can without. */
export function withSteps<T extends WorkstreamSummaryDto>(
  run: T,
  steps: RunSteps,
): T & { readonly steps: readonly WorkstreamStep[] } {
  return { ...run, steps: steps.get(run.id) ?? NO_STEPS };
}
