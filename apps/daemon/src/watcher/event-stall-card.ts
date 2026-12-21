import { type ProjectId, Urgency } from '@10db/contracts';
import { findOpenByFoldKey } from '@10db/db';
import type { StateStore } from '../events';
import { CardTier, decidedByRule, type InboxService } from '../inbox';

const RESOLVED = 'File events arrive again';
const SINCE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The fold key of a project's file-event stall card. */
export const eventStallFoldKey = (projectId: ProjectId): string => `file-events-stall:${projectId}`;

/**
 * The status card for a project whose watched copies are not getting file events: what stopped, what that
 * does to what 10db sees, and what to do. It closes itself once events arrive again. Nothing is asked, since
 * a stall of the system's own file events is not something 10db can restart.
 */
export function raiseEventStallCard(
  deps: { readonly inbox: InboxService },
  input: { readonly projectId: ProjectId; readonly lastHeard: Date },
): void {
  deps.inbox.flag({
    projectId: input.projectId,
    workstreamId: null,
    tier: CardTier.Status,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'file events arrive again (watcher/file-event-probe)' },
    decision: decidedByRule(),
    title: 'Your Mac has stopped telling 10db about file changes',
    body: [
      `10db writes a small file of its own every 30 seconds to see whether the system reports it, and it last did at ${SINCE.format(input.lastHeard)}.`,
      'While this lasts, a write a task makes outside its claims may not be flagged as it happens, and may have been missed. 10db checks every task’s files again when events come back, and when each step ends, so it is flagged late rather than lost.',
      "What to do: restarting your Mac clears it, since the system's file-event service can't be restarted from 10db. Tasks keep working meanwhile. This card closes itself once events arrive again.",
    ].join('\n\n'),
    foldKey: eventStallFoldKey(input.projectId),
  });
}

/** Closes the project's stall card, if one is open. */
export function clearEventStallCard(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  projectId: ProjectId,
): void {
  const card = findOpenByFoldKey(deps.state.db, projectId, eventStallFoldKey(projectId));
  if (card !== undefined) deps.inbox.resolve(card.id, RESOLVED);
}
