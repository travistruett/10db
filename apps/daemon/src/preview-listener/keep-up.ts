import type { ProjectId } from '@10db/contracts';
import type { Clock } from '../clock';
import type { Logger } from '../log';
import type { HoldAnswer } from '../preview';
import type { PreviewSession } from './sessions';

/** A page asks for hundreds of files at once; the hold lasts minutes, so one ask covers them all. */
const RENEW_EVERY_MS = 30_000;

/**
 * Keeps a project's app running while its preview is looked at, by renewing the preview's own hold, which starts the
 * app when nothing answers. The result asks and answers at once: why the last try left the app down, or null.
 */
export function createKeepUp(deps: {
  readonly clock: Clock;
  readonly log: Logger;
  readonly hold: (projectId: ProjectId) => Promise<HoldAnswer>;
}): (session: PreviewSession) => string | null {
  const asked = new Map<ProjectId, { at: number; why: string | null }>();
  return ({ projectId }) => {
    const now = deps.clock.now().getTime();
    const last = asked.get(projectId);
    // Either way: a clock set back would otherwise stop the renewing until it caught up, and the app with it.
    if (last !== undefined && Math.abs(now - last.at) < RENEW_EVERY_MS) return last.why;
    const entry = { at: now, why: last?.why ?? null };
    asked.set(projectId, entry);
    deps.hold(projectId).then(
      (answer) => {
        entry.why = answer.up ? null : answer.why;
      },
      (error: unknown) => {
        deps.log.warn({ error: String(error), projectId }, 'preview: could not keep the app up');
      },
    );
    return entry.why;
  };
}
