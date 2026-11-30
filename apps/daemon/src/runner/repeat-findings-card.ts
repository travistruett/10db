import {
  BuilderOwns,
  Urgency,
  parseFindings,
  type InboxItemDto,
  type TaskDto,
  type WorkstreamId,
} from '@10db/contracts';
import { findOpenByFoldKey, type RetryLimitFindings, type WriteContext } from '@10db/db';
import {
  BY_ANSWER,
  CardTier,
  decidedByBuilder,
  fixedCriterion,
  flagCard,
  REPEAT_FINDINGS_DETAIL,
  RepeatFindingsChoice,
  RepeatFindingsDetail,
} from '../inbox';

/** The fold key of a retry-limit follow-up's repeat-findings card: one per task. */
const foldKeyOf = (task: TaskDto): string => `findings-repeat:${task.id}`;

/** Which step's words the card uses for a round. */
const stepWords = (role: string): string => (role === 'QA' ? 'QA check' : `${role} step`);

/**
 * Raises the card for a retry-limit follow-up whose own run shipped with open findings too, in place of
 * a further follow-up: it carries what each round found, for the builder. A second rejection of the
 * same run (QA after review) adds its round to the open card, so the run keeps one card. The title names
 * the task the findings started from, and the round the card has reached.
 */
export function raiseRepeatFindings(
  ctx: WriteContext,
  input: {
    readonly task: TaskDto;
    readonly parent: TaskDto;
    readonly workstreamId: WorkstreamId;
    readonly found: RetryLimitFindings;
  },
): InboxItemDto {
  const { task, parent, found } = input;
  const foldKey = foldKeyOf(task);
  const open = findOpenByFoldKey(ctx.tx, task.projectId, foldKey);
  const before = RepeatFindingsDetail.safeParse(open?.detail?.[REPEAT_FINDINGS_DETAIL]).data;
  // Round 1 is the work that first shipped with findings; the follow-up's first attempt is round 2.
  const rounds = (before?.rounds ?? 1) + 1;
  const criteria = [
    ...new Set([
      ...(before?.criteria ?? []),
      ...parseFindings(found.notes).map((f) => fixedCriterion(f.text)),
    ]),
  ];
  const round = `Round ${String(rounds)} (${stepWords(found.role)} on "${task.title}"):\n${found.notes}`;
  const body =
    open === undefined
      ? [
          `"${parent.title}" shipped with problems its review found. 10db filed "${task.title}" to fix them, and its ${stepWords(found.role)} still found problems after the fix attempts. 10db filed nothing further, so these are still open:`,
          round,
          'Nothing here needs an answer unless you want to act on it; the work itself shipped.',
        ].join('\n\n')
      : [
          // Everything above the closing line is kept; the new round goes before it.
          open.body.split('\n\n').slice(0, -1).join('\n\n'),
          round,
          'Nothing here needs an answer unless you want to act on it; the work itself shipped.',
        ].join('\n\n');
  return flagCard(ctx, {
    projectId: task.projectId,
    workstreamId: input.workstreamId,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    title: `Still open after round ${String(rounds)}: ${parent.title}`,
    body,
    options: [
      {
        label: RepeatFindingsChoice.LeaveIt,
        description: 'The work shipped; these findings stay noted here and nothing more is filed',
      },
    ],
    recommendation: RepeatFindingsChoice.LeaveIt,
    detail: { [REPEAT_FINDINGS_DETAIL]: { rounds, criteria } },
    foldKey,
    refresh: true,
  });
}
