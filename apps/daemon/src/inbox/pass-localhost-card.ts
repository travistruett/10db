import {
  BuilderOwns,
  InboxKind,
  Urgency,
  type InboxAnswer,
  type InboxItemDto,
  type ProjectId,
} from '@10db/contracts';
import { patchProject, type WriteContext } from '@10db/db';
import { BY_ANSWER, CardTier, decidedByBuilder } from './card-tier';
import { fitTitle, nameIn } from './card-words';
import type { InboxService } from './service';

// A pass the builder did not start at the start page (a follow-on a merged pull request opens) can't
// ask for Allow localhost in place, so it waits and leaves one card per project (spec §7.1).

const DETAIL = 'passLocalhost';

/** The answers the card offers; it shows them as written. */
export const PassLocalhostChoice = {
  TurnOn: 'Allow Localhost',
  Discard: 'Discard',
} as const;
export type PassLocalhostChoice = (typeof PassLocalhostChoice)[keyof typeof PassLocalhostChoice];

/** The fold key of a project's card; one per project, whatever number of passes wait. */
export function passLocalhostFoldKey(projectId: ProjectId): string {
  return `pass-localhost:${projectId}`;
}

/**
 * The one card for a project whose passes wait at Allow localhost: the app of every pass of the
 * project may then connect to local services, which the card says before it is answered.
 */
export function raisePassLocalhostCard(
  deps: { readonly inbox: InboxService },
  project: { readonly id: ProjectId; readonly name: string },
): InboxItemDto {
  return deps.inbox.flag({
    projectId: project.id,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(`Let ${nameIn(project.name)}'s tasks reach the app on your Mac?`),
    brief: {
      happened:
        'Pictures of Workbench pages need the app running on localhost, and Allow Localhost is off.',
      yours:
        'Allow Localhost lets the project’s app and tasks reach local services on this Mac, so only you can turn it on.',
      did: ['Held the waiting pages instead of starting them.'],
      ifLeft: 'The waiting pages stay stopped until you decide.',
    },
    body: [
      `${project.name}'s app needs Allow Localhost to show its pages.`,
      "Turning it on lets this project's UI Workbench apps, and its tasks, connect to local services on this Mac. Settings › Sandbox has the same switch.",
    ].join('\n'),
    options: [
      {
        label: PassLocalhostChoice.TurnOn,
        description: 'Turns Allow Localhost on for this project and starts the waiting pages.',
      },
      {
        label: PassLocalhostChoice.Discard,
        description: 'Leaves it off, and the waiting pages stay stopped until you decide.',
      },
    ],
    recommendation: PassLocalhostChoice.TurnOn,
    detail: { [DETAIL]: true },
    foldKey: passLocalhostFoldKey(project.id),
  });
}

/** Whether the card is a project's Allow localhost ask for waiting passes. */
export function isPassLocalhostCard(item: InboxItemDto): boolean {
  return item.kind === InboxKind.Flag && item.detail?.[DETAIL] === true;
}

/**
 * Turn On sets the project's Allow localhost in the answer's own transaction, as the builder's own
 * setting does; Discard leaves it as it is.
 */
export function applyPassLocalhostChoice(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): void {
  if (!isPassLocalhostCard(item)) return;
  if (answer.choice === PassLocalhostChoice.TurnOn)
    patchProject(ctx, item.projectId, { sandboxLoopback: true });
}
