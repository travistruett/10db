import { InvalidError } from '@10db/contracts';

/** Refuses a change that would write files through a filter, which the daemon's git never runs. */
export function refuseFilters(found: readonly { path: string; filter: string }[]): void {
  if (found.length === 0) return;
  const named = found
    .slice(0, 5)
    .map((f) => `${f.path} (${f.filter})`)
    .join(', ');
  throw new InvalidError(
    `${named} asks for a filter (Git LFS, for one), which 10db does not run in Your folder. Do this in your own terminal.`,
  );
}
