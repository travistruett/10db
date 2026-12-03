import type { ResearchRunDto } from '@10db/contracts';
import { runName } from './run-words';

/** The runs a panel's search keeps, by name. */
export function runsNamed(runs: readonly ResearchRunDto[], query: string) {
  const q = query.trim().toLowerCase();
  return q === ''
    ? runs
    : runs.filter((run) => (run.name ?? runName(run.input)).toLowerCase().includes(q));
}
