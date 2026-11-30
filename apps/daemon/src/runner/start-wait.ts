import type { WorkstreamId } from '@10db/contracts';
import { listSessions, type DbReader } from '@10db/db';

/**
 * How long a run waits before its session is tried again, after its first, second and every later start
 * that failed before the adapter sent a prompt.
 */
export const START_WAITS_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;

/** The waits after which the account's card asks the builder instead of only saying. */
export const START_WAITS_BEFORE_ASK = 3;

/** A session that ended before any prompt on a cause that may pass: the run waits and tries again. */
const UNSENT = ':unsent';
/** A session that ended before any prompt for another reason: nothing ran, and a retry changes nothing. */
const NO_PROMPT = ':noprompt';

/** The exit reason a crashed or refused session is recorded with, by what the adapter said of its prompt. */
export function endedExit(outcome: {
  readonly kind: 'crashed' | 'refused';
  readonly beforeFirstTurn?: true;
  readonly noPrompt?: true;
}): string {
  if (outcome.beforeFirstTurn) return `${outcome.kind}${UNSENT}`;
  return outcome.noPrompt ? `${outcome.kind}${NO_PROMPT}` : outcome.kind;
}

const isUnsent = (exitReason: string | null): boolean => exitReason?.endsWith(UNSENT) === true;

/**
 * What a run waits for after sessions that failed before their first prompt: how many in a row, and when
 * the next try may start. Read from the run's own sessions, so a daemon restart keeps it and no other
 * writer can lose it. A session still running is not counted, so a retry in flight keeps the wait it
 * came from. A run with no such failure at its tail waits for nothing.
 */
export function startWait(
  db: DbReader,
  id: WorkstreamId,
): { readonly waits: number; readonly until: Date | null } {
  const ended = listSessions(db, id).filter((s) => s.endedAt !== null);
  let waits = 0;
  for (let i = ended.length - 1; i >= 0; i -= 1) {
    if (!isUnsent(ended[i]?.exitReason ?? null)) break;
    waits += 1;
  }
  const last = ended[ended.length - 1];
  if (waits === 0 || last?.endedAt == null) return { waits: 0, until: null };
  const wait = START_WAITS_MS[Math.min(waits, START_WAITS_MS.length) - 1] ?? START_WAITS_MS[0];
  return { waits, until: new Date(Date.parse(last.endedAt) + wait) };
}

/** Whether none of the run's sessions ever sent a prompt (or it had none): there is no work to ship. */
export function neverStarted(db: DbReader, id: WorkstreamId): boolean {
  return listSessions(db, id).every(
    (s) =>
      s.exitReason !== null && (s.exitReason.endsWith(UNSENT) || s.exitReason.endsWith(NO_PROMPT)),
  );
}
