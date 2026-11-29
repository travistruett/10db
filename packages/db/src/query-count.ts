import type Database from 'better-sqlite3';

/** The statement methods that run SQL; each call is one query. */
const RUNNING_METHODS = ['run', 'get', 'all', 'iterate'] as const;

let total = 0;
let counting = false;

/**
 * How many statements this process has run since it started, on any connection. A unit of work reads it
 * before and after to learn its own query count; the count is monotonic, so a difference is exact for
 * work that does not yield to other work in between.
 */
export function queryCount(): number {
  return total;
}

/**
 * Starts counting every statement run through `better-sqlite3`, once per process. The methods are wrapped
 * on the statement prototype, so a statement drizzle prepares and one prepared by hand are both counted.
 */
export function countQueries(client: Database.Database): void {
  if (counting) return;
  const prototype: unknown = Object.getPrototypeOf(client.prepare('SELECT 1'));
  if (typeof prototype !== 'object' || prototype === null) return;
  counting = true;
  for (const name of RUNNING_METHODS) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
    const original: unknown = descriptor?.value;
    if (descriptor === undefined || typeof original !== 'function') continue;
    Object.defineProperty(prototype, name, {
      ...descriptor,
      value: function counted(this: unknown, ...args: unknown[]): unknown {
        total += 1;
        return Reflect.apply(original, this, args);
      },
    });
  }
}
