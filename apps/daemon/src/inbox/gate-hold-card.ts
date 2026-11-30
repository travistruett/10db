import { BuilderOwns, type ProjectId, Urgency } from '@10db/contracts';
import { findOpenByFoldKey, getProject } from '@10db/db';
import type { StateStore } from '../events';
import type { InboxService } from './service';
import { CardTier, decidedByRule } from './card-tier';

/**
 * How long the hold stands before it asks. It is shorter than the hold's own limit (`GATE_HOLD_MAX_MS`,
 * half an hour), after which the gate's failure stands and fix tasks start, so the builder is asked first.
 */
const ASKS_AFTER_MS = 15 * 60_000;

const PASSED = 'The gate got past its environment check';
const STOPPED = 'The gate stopped waiting for its environment and its result stands';

function foldKey(projectId: ProjectId): string {
  return `gate-hold:${projectId}`;
}

/**
 * The one card for a project whose gates are held because its environment isn't ready (a dev stack out
 * of step with the checkout): what the gate asked for, and that 10db retries by itself. A status card
 * that closes when a held gate gets through; every held gate of the project shares it. After 15 minutes it asks the
 * builder to start the stack, before the hold's half-hour limit ends and the gate's failure stands.
 */
export function raiseGateHoldCard(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  input: { readonly projectId: ProjectId; readonly reason: string },
): void {
  const name = getProject(deps.state.db, input.projectId).name;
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
    escalation: {
      afterMs: ASKS_AFTER_MS,
      owns: BuilderOwns.YourHands,
      options: [
        {
          label: 'Keep Waiting',
          description:
            'Changes nothing: the gate runs again every minute and goes on once the stack is up',
        },
      ],
    },
    title: `${name}'s dev stack isn't in sync: its gates are waiting`,
    body: [
      `The gate printed this line (quoted as text): "${input.reason.replace(/"/g, "'")}"`,
      'Tasks whose gate hit this wait instead of failing. 10db runs the gate again every minute and goes on once it passes; this card closes itself then.',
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
