import type { z } from 'zod';
import type { CommandDeps } from './commands';

/**
 * An action's request: its answer parsed, or undefined when the app answered in a shape this skill doesn't
 * read. The action has happened by then, so that is not an error: the caller says what was sent. A refusal
 * (an HTTP error) still throws.
 */
export async function send<S extends z.ZodType>(
  deps: CommandDeps,
  method: string,
  path: string,
  schema: S,
  body?: unknown,
): Promise<z.output<S> | undefined> {
  const parsed = schema.safeParse(await deps.api(method, path, body));
  return parsed.success ? parsed.data : undefined;
}

/** What an action prints when it went through and the answer can't say more; never advice to send it again. */
export function sentUnread(deps: CommandDeps, what: string, check: string): Promise<void> {
  deps.out(
    `Sent: ${what}. 10db answered in a shape this skill doesn't read; check before retrying: ${check}.`,
  );
  return Promise.resolve();
}
