import type { CommandDeps } from './commands';
import { TendbError } from './errors';

/** The JSON in a file a command line names; throws saying why it could not be read. */
export function readJson(deps: CommandDeps, file: string): unknown {
  try {
    return JSON.parse(deps.readFile(file));
  } catch (e) {
    throw new TendbError(
      `Couldn't read ${file} as JSON: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
