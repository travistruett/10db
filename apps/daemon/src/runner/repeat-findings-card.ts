import {
  BuilderOwns,
  fixedCriterion,
  Urgency,
  parseFindings,
  type InboxItemDto,
  type TaskDto,
  type WorkstreamId,
} from '@10db/contracts';
import { findOpenByFoldKey, type RetryLimitFindings, type WriteContext } from '@10db/db';
import {
  CardTier,
  decidedByBuilder,
  flagCard,
  REPEAT_FINDINGS_DETAIL,
  RepeatFindingsChoice,
  RepeatFindingsDetail,
} from '../inbox';

/** The fold key of a retry-limit follow-up's repeat-findings card: one per task. */
const foldKeyOf = (task: TaskDto): string => `findings-repeat:${task.id}`;

/** Which step's words the card uses for a round. */
const stepWords = (role: string): string => (role === 'QA' ? 'QA check' : `${role} step`);

/** The findings of a round that the next round no longer has, those it still has, and any new one. */
function whatChanged(before: readonly string[], now: readonly string[], round: number): string {
  const fixed = before.filter((t) => !now.includes(t));
  const kept = now.filter((t) => before.includes(t));
  const added = now.filter((t) => !before.includes(t));
  const list = (items: readonly string[]): string => items.map((t) => `  - ${t}`).join('\n');
  return [
    `Round ${String(round)} changed:`,
    fixed.length > 0 ? `Fixed:\n${list(fixed)}` : 'Fixed: nothing it had listed',
    ...(kept.length > 0 ? [`Still open:\n${list(kept)}`] : []),
    ...(added.length > 0 ? [`New:\n${list(added)}`] : []),
  ].join('\n');
}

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
  const now = parseFindings(found.notes).map((f) => f.text);
  // Round 1 is the work that first shipped with findings; the follow-up's first attempt is round 2.
  const rounds = [...(before?.rounds ?? []), now];
  const number = rounds.length + 1;
  const previous = before?.rounds.at(-1);
  const lines = [
    `Round ${String(number)} (${stepWords(found.role)} on "${task.title}") found:`,
    found.notes,
    ...(previous === undefined ? [] : [whatChanged(previous, now, number)]),
  ].join('\n');
  const intro = `"${parent.title}" shipped with problems its review found. 10db filed "${task.title}" to fix them, and its ${stepWords(found.role)} still found problems after the fix attempts. 10db filed nothing further, so these are still open. Fix Them files one task with a criterion for each open finding; Leave Them files nothing and closes this card.`;
  const body = open === undefined ? [intro, lines].join('\n\n') : [open.body, lines].join('\n\n');
  return flagCard(ctx, {
    projectId: task.projectId,
    workstreamId: input.workstreamId,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: 'the builder answers, or a later task already carries a criterion for each open finding (resolveCoveredFindingCards)',
    },
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    title: `Still open after round ${String(number)}: ${parent.title}`,
    body,
    options: [
      {
        label: RepeatFindingsChoice.FixThem,
        description: 'Files one task whose criteria are the findings still open',
      },
      {
        label: RepeatFindingsChoice.LeaveThem,
        description: 'The work shipped; nothing more is filed and this card closes',
      },
    ],
    recommendation: RepeatFindingsChoice.FixThem,
    detail: {
      [REPEAT_FINDINGS_DETAIL]: {
        parentId: parent.id,
        notes: [...(before?.notes ?? []), found.notes],
        roles: [...(before?.roles ?? []), found.role],
        criteria: [...new Set(now.map(fixedCriterion))],
        rounds,
      },
    },
    foldKey,
    refresh: true,
  });
}
