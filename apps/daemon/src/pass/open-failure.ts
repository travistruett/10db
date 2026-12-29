import { ConflictError } from '@10db/contracts';
import { GitError } from '../git';

/** What an open that git refused reaches the builder as; any other error is passed on as it is. */
export function openFailure(error: unknown): unknown {
  if (error instanceof GitError)
    return new ConflictError(
      `Your folder could not be opened for the UI Workbench: ${error.message}`,
    );
  return error;
}
