import type { z } from 'zod';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';

/** The API's answer checked against `schema`; throws naming the call when the shape is wrong. */
export async function call<S extends z.ZodType>(
  deps: CommandDeps,
  method: string,
  path: string,
  schema: S,
  body?: unknown,
): Promise<z.output<S>> {
  const raw = await deps.api(method, path, body);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new TendbError(
      `${method} ${path} answered something this skill doesn't understand: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

/** A checked GET. */
export async function read<S extends z.ZodType>(
  deps: CommandDeps,
  path: string,
  schema: S,
): Promise<z.output<S>> {
  return call(deps, 'GET', path, schema);
}

/** An eval answer checked against `schema`; its refusal names the call and leaves zod's detail out. */
export function parseEvalAnswer<T>(
  schema: { safeParse(v: unknown): { success: boolean; data?: T } },
  raw: unknown,
  what: string,
): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success || parsed.data === undefined) {
    throw new TendbError(`${what} answered something this skill doesn't understand.`);
  }
  return parsed.data;
}
