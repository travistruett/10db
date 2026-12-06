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
import { CardTier, decidedByBuilder, flagCard, OutOfMovesKind, outOfMovesFields } from '../inbox';

/**
 * Why the card is raised: the fix tasks are spent, the fix was cancelled, every open check is a measurement 10db
 * timed at landing and found not met, or a measurement is open among other checks once the change has landed.
 */
export type UnprovenWhy = 'rounds_spent' | 'fix_cancelled' | 'measured' | 'open_at_landing';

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
  if (input.why === 'measured') return `10db measured "${first}"${more} on ${task}: not met`;
  if (input.why === 'open_at_landing') return `"${first}"${more} on ${task} is not proven`;
  if (input.why === 'fix_cancelled') return `The fix for "${first}" on ${task} was cancelled`;
  return `10db couldn't prove "${first}"${more} on ${task} after ${String(input.attempts)} attempts`;
}

/**
 * Raises the builder's card for a landed run whose checks 10db could not prove: its fix tasks are spent, or the
 * fix it filed was cancelled. The change stays landed and nothing waits on the card. It is keyed by the run and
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
  });
  const lead = {
    fix_cancelled: 'The fix task for these checks was cancelled, so they are still unproven:',
    rounds_spent: `10db filed fix tasks for these checks, and they are still unproven after ${String(input.attempts)} attempts:`,
    measured: 'These measurements are not met by the numbers 10db took when the change landed:',
    open_at_landing:
      'These checks are not proven now that the change has landed, and a measurement among them is not met or not measured by the lane:',
  }[input.why];
  flagCard(ctx, {
    projectId: input.projectId,
    workstreamId: input.workstreamId,
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: { by: 'withdrawn', when: 'the builder answers' },
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    title: titleOf(input),
    brief,
    body: [lead, ...input.results.map((r) => `- ${r.criterion}: ${foundNote(r.note)}`)].join('\n'),
    options,
    detail,
    foldKey: input.foldKey ?? unprovenCardKey(input.workstreamId, round),
  });
}
