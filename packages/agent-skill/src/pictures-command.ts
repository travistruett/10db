import { TaskId, TaskPictureSummary } from '@10db/contracts';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { AppUnreachableError, TendbError } from './errors';

const USAGE = `usage: ${usageOf('pictures')}`;
const UNREADABLE = 'The 10db app answered pictures in a form this skill does not read.';

/**
 * Fixed words for each way the app can turn the read down. A server's body or message is never shown, nor the
 * ID asked for: only what the skill read on this Mac when the app could not be reached at all.
 */
function refusalOf(e: TendbError): TendbError {
  if (e instanceof AppUnreachableError) return e;
  switch (e.status) {
    case 401:
      return new TendbError('10db refused the token (401). Restart the app or rerun.', 401);
    case 404:
      return new TendbError('No task has that ID.', 404);
    case 403:
      return new TendbError('This 10db app refuses the pictures read; update the app.', 403);
    case 409:
      return new TendbError(
        "This 10db-task skill isn't the one this 10db app ships. Restart 10db to update it.",
        409,
      );
    case null:
      return new TendbError(UNREADABLE);
    default:
      return new TendbError('The 10db app could not answer the pictures read.', e.status);
  }
}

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
    if (e instanceof TendbError) throw refusalOf(e);
    throw e;
  }
  const summary = TaskPictureSummary.safeParse(raw);
  if (!summary.success || summary.data.taskId !== taskId.data) throw new TendbError(UNREADABLE);
  deps.out(JSON.stringify(summary.data, null, 2));
}
