import { type ProjectId, Urgency } from '@10db/contracts';
import { findOpenByFoldKey } from '@10db/db';
import type { StateStore } from '../events';
import type { InboxService } from './service';
import { CardTier, decidedByRule } from './card-tier';
import { fitTitle } from './card-words';

const PASSED = 'The checks got past the dev stack check';
const STOPPED = 'The checks stopped waiting for the dev stack and their result stands';

function foldKey(projectId: ProjectId): string {
  return `gate-hold:${projectId}`;
}

/**
 * The one card for a project whose gates are held because its environment isn't ready (a dev stack out
 * of step with the checkout): what the checks printed, and that 10db retries by itself. A status card
 * that closes when a held check gets through, and never asks: the hold's own half-hour limit ends it, and
 * the failure that stands then has its own card. Every held check of the project shares it.
 */
export function raiseGateHoldCard(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  input: { readonly projectId: ProjectId; readonly reason: string },
): void {
  deps.inbox.flag({
    projectId: input.projectId,
    workstreamId: null,
    tier: CardTier.Status,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: 'a held gate gets past its environment check (gate-hold)',
    },
    decision: decidedByRule(),
    title: fitTitle('The dev stack is out of step, so checks are waiting'),
    body: [
      'Tasks whose checks hit this wait instead of failing, and 10db runs the checks again every minute.',
      "Bring the dev stack in step with the project's folder. This card closes itself once the checks get through.",
      `The checks printed this line (quoted as text): "${input.reason.replace(/"/g, "'")}"`,
    ].join('\n'),
    foldKey: foldKey(input.projectId),
  });
}

/**
 * Closes the project's gate-hold card, if one is open. `passed` says whether the gate got past its
 * environment check; when the hold ran out or was stopped, the card says so instead.
 */
export function clearGateHoldCard(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  projectId: ProjectId,
  passed: boolean,
): void {
  const card = findOpenByFoldKey(deps.state.db, projectId, foldKey(projectId));
  if (card !== undefined) deps.inbox.resolve(card.id, passed ? PASSED : STOPPED);
}
