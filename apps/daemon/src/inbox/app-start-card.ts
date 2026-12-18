import type { ProjectId } from '@10db/contracts';
import type { StateStore } from '../events';
import type { InboxService } from './service';
import { CardTier } from './card-tier';

const MAX_COMMAND_CHARS = 400;
const MAX_SAW_CHARS = 1200;

const flat = (text: string, max: number): string => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
};

/**
 * The notice for a project whose dev stack 10db tried to bring up for a picture or a sign-in and
 * could not: what it ran and what it saw. The picture or sign-in is skipped and 10db does not try
 * again by itself until the wait has passed. Nothing waits on the builder, so it is an Activity
 * line, not a card.
 */
export function raiseAppStartCard(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  input: {
    readonly projectId: ProjectId;
    readonly projectName: string;
    readonly appUrl: string;
    /** What 10db ran, as the builder wrote it; null when it ran nothing (Docker Desktop never came up). */
    readonly ran: string | null;
    /** What it saw: the exit, the deadline it passed, or the tail of the output. */
    readonly saw: string;
  },
): void {
  deps.inbox.notice({
    tier: CardTier.Notice,
    projectId: input.projectId,
    taskId: null,
    key: `app-start:${input.projectId}`,
    tone: 'warning',
    line: `${input.projectName}'s app did not start`,
    body: [
      `Nothing answered at ${input.appUrl}, so 10db tried to bring the app up for a picture or a sign-in. The picture or sign-in was skipped.`,
      input.ran === null
        ? 'It ran: nothing; Docker Desktop was needed first.'
        : `It ran (quoted as text): "${flat(input.ran, MAX_COMMAND_CHARS).replace(/"/g, "'")}"`,
      `It saw: ${flat(input.saw, MAX_SAW_CHARS)}`,
      "10db tries once, and again after a wait if a later picture needs the app; it never loops. Check the app's start command in Settings › App Preview.",
    ].join('\n'),
  });
}
