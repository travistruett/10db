import {
  AppOpenHow,
  type CopyId,
  type ProjectId,
  type RunningApp,
  type TaskId,
} from '@10db/contracts';
import { CardTier, type NoticeInput } from '../inbox';

// A copy app no one has looked at stops. Its copy stays and a notice, not a card, says so: starting it again is
// Open Preview. Looking is a lease, a Preview window the shell reports once a minute, or the builder opening it.

/** How long an app may go unseen before it is stopped. */
export const IDLE_STOP_MS = 15 * 60_000;
/** A Preview window is reported every minute: one not reported for this long is closed. */
export const BEAT_GRACE_MS = 150_000;

/**
 * Whether an app is stopped for idleness. One a stop is refused for (a lease, a live run of its batch, a Preview
 * window) never is, and one opened in the builder's browser stops only for the budget: the browser tab says
 * nothing of whether it is looked at.
 */
export function idleDue(app: Pick<RunningApp, 'idleMs' | 'openedIn' | 'refusesStop'>): boolean {
  return (
    app.refusesStop === null && app.openedIn !== AppOpenHow.Browser && app.idleMs >= IDLE_STOP_MS
  );
}

/** The one line an idle stop leaves in Activity. */
export function idleStopNotice(input: {
  readonly projectId: ProjectId;
  readonly taskId: TaskId | null;
  readonly copyId: CopyId;
  readonly label: string;
}): NoticeInput {
  return {
    tier: CardTier.Notice,
    projectId: input.projectId,
    taskId: input.taskId,
    key: `app-idle:${input.copyId}`,
    tone: 'info',
    line: `10db stopped the app of ${input.label}: no one looked at it for ${String(IDLE_STOP_MS / 60_000)} minutes`,
    body: 'Its copy stays. Open Preview starts the app again.',
  };
}
