import { fenceFor } from '@10db/contracts';

/**
 * Text between backtick fences longer than any run of backticks inside it, so it cannot close its own fence.
 * A decision fences what a builder or an agent wrote under a line that says it is data.
 */
export function fenced(text: string): string {
  const fence = fenceFor(text);
  return `${fence}\n${text}\n${fence}`;
}
