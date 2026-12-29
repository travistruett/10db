import { FrictionKind, type ProjectId, type SessionId, type ToolCallView } from '@10db/contracts';
import { isFrictionLogOn, recordFriction } from '@10db/db';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { checkedNote, observedFriction, type Friction } from './observe';

interface Deps {
  readonly state: StateStore;
  readonly logger: Pick<Logger, 'warn'>;
}

/** The most calls remembered as counted: an agent can report one finished call more than once. */
const CALLS_KEPT = 2_000;
const counted = new Set<string>();

/** Logs `friction` unless the project's log is off; whether it was. */
function log(state: StateStore, projectId: ProjectId, friction: Friction): boolean {
  return state.write((ctx) => {
    if (!isFrictionLogOn(ctx.tx, projectId)) return false;
    recordFriction(ctx, { projectId, ...friction });
    return true;
  });
}

/**
 * Logs what a finished call of a session left behind, once per call. Never throws: the log must not stop the
 * session it watches.
 */
export function recordToolFriction(
  deps: Deps,
  projectId: ProjectId,
  sessionId: SessionId,
  call: ToolCallView,
): void {
  try {
    const found = observedFriction(call);
    const key = `${sessionId}:${call.id}`;
    if (found === null || counted.has(key)) return;
    counted.add(key);
    if (counted.size > CALLS_KEPT) {
      const [oldest] = counted;
      if (oldest !== undefined) counted.delete(oldest);
    }
    log(deps.state, projectId, found);
  } catch (error) {
    deps.logger.warn({ projectId, err: error }, 'could not log a refused or stopped call');
  }
}

/** Logs a session's own note, and answers what the session is told. Never throws. */
export function noteFriction(deps: Deps, projectId: ProjectId, note: string): string {
  const checked = checkedNote(note);
  if (!checked.ok) return checked.refusal;
  try {
    return log(deps.state, projectId, { kind: FrictionKind.Note, text: checked.text })
      ? 'Logged. Carry on with your work.'
      : "Friction logging is off for this project, so this wasn't kept. Carry on with your work.";
  } catch (error) {
    deps.logger.warn({ projectId, err: error }, 'could not log a friction note');
    return "The note couldn't be saved. Carry on with your work.";
  }
}
