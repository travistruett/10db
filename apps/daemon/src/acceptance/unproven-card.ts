import {
  BuilderOwns,
  clipText,
  foundNote,
  Urgency,
  type AcceptanceCriterionResult,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { fixRoundOf, getWorkstreamRow, unprovenFollowUpOf, type WriteContext } from '@10db/db';
import {
  CardTier,
  decidedByBuilder,
  flagCard,
  OutOfMovesKind,
  outOfMovesFields,
  UnprovenWhy,
} from '../inbox';

/** One card per run and round, so a fix cancelled after Spend More Attempts raises a new one. */
export const unprovenCardKey = (workstreamId: WorkstreamId, round: number): string =>
  `unproven:${workstreamId}:${String(round)}`;

/** One card per run and landed commit for open measurements, so a sweep in any round raises it once. */
export const measuredCardKey = (workstreamId: WorkstreamId, landedSha: string | null): string =>
  `unproven-measured:${workstreamId}:${landedSha ?? 'none'}`;

/** The longest a check or task title runs in the card's own title. */
const TITLE_ROOM = 80;

function titleOf(input: {
  readonly taskTitle: string;
  readonly results: readonly AcceptanceCriterionResult[];
  readonly attempts: number;
  readonly why: UnprovenWhy;
}): string {
  const first = clipText(input.results[0]?.criterion ?? input.taskTitle, TITLE_ROOM);
  const task = clipText(input.taskTitle, TITLE_ROOM);
  const more = input.results.length > 1 ? ` and ${String(input.results.length - 1)} more` : '';
  const what = `"${first}"${more} on ${task}`;
  const is = more === '' ? 'is' : 'are';
  switch (input.why) {
    case UnprovenWhy.RoundsSpent:
      return `Landed, but ${what} ${is} unproven after ${String(input.attempts)} attempts`;
    case UnprovenWhy.FixCancelled:
      return `Landed: the fix task for ${what} was cancelled`;
    case UnprovenWhy.FixMissing:
      return `Landed: the fix task for ${what} is missing`;
    case UnprovenWhy.Measured:
      return `Landed, but 10db measured ${what} as not met`;
    case UnprovenWhy.OpenAtLanding:
      return `Landed, but ${what} ${is} not proven`;
  }
}

/** The first line of the card's body, above the open checks. */
function leadOf(why: UnprovenWhy, attempts: number): string {
  switch (why) {
    case UnprovenWhy.RoundsSpent:
      return `The change is landed. 10db filed fix tasks for these checks, and they are still unproven after ${String(attempts)} attempts:`;
    case UnprovenWhy.FixCancelled:
      return 'The change is landed. The fix task for these checks was cancelled, so they are still unproven:';
    case UnprovenWhy.FixMissing:
      return 'The change is landed. The fix task for these checks is no longer on the board, so they are still unproven:';
    case UnprovenWhy.Measured:
      return 'The change is landed. These measurements are not met by the numbers 10db took when it landed:';
    case UnprovenWhy.OpenAtLanding:
      return 'The change is landed. These checks are not proven, or 10db could not time a measurement among them:';
  }
}

/**
 * Raises the builder's card for a landed run with open checks (`UnprovenWhy` says why no fix task is working on
 * them). The change stays landed and no run waits on the card. It is keyed by the run and
 * the round, so a repeat sweep raises nothing and a later cancelled fix raises one new card.
 */
export function raiseUnprovenOutOfMoves(
  ctx: WriteContext,
  input: {
    readonly workstreamId: WorkstreamId;
    readonly projectId: ProjectId;
    readonly taskTitle: string;
    readonly results: readonly AcceptanceCriterionResult[];
    readonly attempts: number;
    readonly why: UnprovenWhy;
    /** Keys the card to something other than the round, when one landing may be swept in several rounds. */
    readonly foldKey?: string;
  },
): void {
  const round =
    unprovenFollowUpOf(ctx.tx, input.workstreamId)?.round ??
    fixRoundOf(ctx.tx, getWorkstreamRow(ctx.tx, input.workstreamId).taskId);
  const { options, detail, brief } = outOfMovesFields({
    kind: OutOfMovesKind.Unproven,
    more: 1,
    batchId: null,
    workstreamId: input.workstreamId,
    subject: input.taskTitle,
    unproven: {
      why: input.why,
      attempts: input.why === UnprovenWhy.RoundsSpent ? input.attempts : null,
    },
  });
  flagCard(ctx, {
    projectId: input.projectId,
    workstreamId: input.workstreamId,
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: { by: 'withdrawn', when: 'the builder answers' },
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    title: titleOf(input),
    brief,
    body: [
      leadOf(input.why, input.attempts),
      ...input.results.map((r) => `- ${r.criterion}: ${foundNote(r.note)}`),
    ].join('\n'),
    options,
    detail,
    foldKey: input.foldKey ?? unprovenCardKey(input.workstreamId, round),
  });
}
