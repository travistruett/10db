import type { WorkstreamId } from '@10db/contracts';
import { listSessions, type DbReader } from '@10db/db';

/**
 * How long a run waits before its session is tried again, after its first, second and every later start
 * that failed before the adapter sent a prompt.
 */
export const START_WAITS_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;

/** The waits after which the account's card asks the builder instead of only saying. */
export const START_WAITS_BEFORE_ASK = 3;

const UNSENT = ':unsent';

/** The exit reason of a session that ended before its first prompt, on a cause that may pass. */
export const unsentExit = (kind: 'crashed' | 'refused'): string => `${kind}${UNSENT}`;

const isUnsent = (exitReason: string | null): boolean =>
  exitReason === unsentExit('crashed') || exitReason === unsentExit('refused');

/**
 * What a run waits for after sessions that failed before their first prompt: how many in a row, and when
 * the next try may start. Read from the run's own sessions, so a daemon restart keeps it and no other
 * writer can lose it. A run with no such failure at its tail waits for nothing.
 */
export function startWait(
  db: DbReader,
  id: WorkstreamId,
): { readonly waits: number; readonly until: Date | null } {
  const sessions = listSessions(db, id);
  let waits = 0;
  for (let i = sessions.length - 1; i >= 0; i -= 1) {
    const session = sessions[i];
    if (session === undefined || !isUnsent(session.exitReason)) break;
    waits += 1;
  }
  const last = sessions[sessions.length - 1];
  if (waits === 0 || last?.endedAt == null) return { waits: 0, until: null };
  const wait = START_WAITS_MS[Math.min(waits, START_WAITS_MS.length) - 1] ?? START_WAITS_MS[0];
  return { waits, until: new Date(Date.parse(last.endedAt) + wait) };
}

/** Whether none of the run's sessions ever sent a prompt: it never started, so there is no work to ship. */
export function neverStarted(db: DbReader, id: WorkstreamId): boolean {
  const sessions = listSessions(db, id);
  return sessions.length > 0 && sessions.every((s) => isUnsent(s.exitReason));
}
