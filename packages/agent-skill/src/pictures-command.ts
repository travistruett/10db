import { TaskId, TaskPictureSummary } from '@10db/contracts';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { fixedRefusal, TendbError } from './errors';

const USAGE = `usage: ${usageOf('pictures')}`;
const UNREADABLE = 'The 10db app answered pictures in a form this skill does not read.';

/** The ID asked for is never shown either. */
const REFUSALS = {
  unreadable: UNREADABLE,
  failed: 'The 10db app could not answer the pictures read.',
  byStatus: {
    404: 'No task has that ID.',
    403: 'This 10db app refuses the pictures read; update the app.',
  },
};

/**
 * Prints one task's picture summary as JSON: its recorded counts, the verdict stored for its newest after, its
 * QA answer and its outlook now, each a count or a fixed category. It reads only, and starts no capture.
 */
export async function picturesCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [ref, ...rest] = args;
  const taskId = TaskId.safeParse(ref);
  if (!taskId.success || rest.length > 0) throw new TendbError(USAGE);
  let raw: unknown;
  try {
    raw = await deps.api('GET', `/tasks/${taskId.data}/picture-summary`);
  } catch (e) {
    if (e instanceof TendbError) throw fixedRefusal(e, REFUSALS);
    throw e;
  }
  const summary = TaskPictureSummary.safeParse(raw);
  if (!summary.success || summary.data.taskId !== taskId.data) throw new TendbError(UNREADABLE);
  deps.out(JSON.stringify(summary.data, null, 2));
}
