import type { LinearReadsDto } from '@10db/contracts';

// What an agent's answer leaves out. The entry's `trims` says it in words.

/** Whether a project can read Linear, without the workspace, the person or the other keys 10db holds. */
export const linearReadsForAgent = (reads: LinearReadsDto): { readonly connected: boolean } => ({
  connected: reads.current !== null,
});
