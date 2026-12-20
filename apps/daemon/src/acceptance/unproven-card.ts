import {
  BuilderOwns,
  foundNote,
  Urgency,
  type AcceptanceCriterionResult,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { findOpenByFoldKey, type WriteContext } from '@10db/db';
import {
  CardTier,
  decidedByBuilder,
  flagCard,
  OUT_OF_MOVES_DETAIL,
  OutOfMovesDetail,
  unprovenCardFields,
  UnprovenWhy,
  type UnprovenRow,
} from '../inbox';

/** The one open unproven card of a project: each landed run with open checks is a row on it. */
export const projectUnprovenKey = (projectId: ProjectId): string => `unproven:${projectId}`;

/** The key of a card raised for one run and round, before the project had one card; a run it handled is left alone. */
export const unprovenCardKey = (workstreamId: WorkstreamId, round: number): string =>
  `unproven:${workstreamId}:${String(round)}`;

/** The key of a card raised for one run and landed commit's open measurements, before the project had one card. */
export const measuredCardKey = (workstreamId: WorkstreamId, landedSha: string | null): string =>
  `unproven-measured:${workstreamId}:${landedSha ?? 'none'}`;

/**
 * Puts a landed run with open checks (`UnprovenWhy` says why no fix task is working on them) on the project's
 * unproven card as a row, opening the card when none is open. The change stays landed and no run waits on the
 * card. A run already a row is left as it is, so a repeat sweep adds nothing; a later sweep's runs join the
 * open card. Returns whether a row was added.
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
  },
): boolean {
  const foldKey = projectUnprovenKey(input.projectId);
  const open = findOpenByFoldKey(ctx.tx, input.projectId, foldKey);
  // The detail is JSON read back from the database: a boundary, so parse it.
  const stored = OutOfMovesDetail.safeParse(open?.detail?.[OUT_OF_MOVES_DETAIL]);
  const rows = stored.success ? (stored.data.rows ?? []) : [];
  if (rows.some((row) => row.workstreamId === input.workstreamId)) return false;
  const row: UnprovenRow = {
    workstreamId: input.workstreamId,
    taskTitle: input.taskTitle,
    why: input.why,
    attempts: input.why === UnprovenWhy.RoundsSpent ? input.attempts : null,
    criteria: input.results.map((r) => ({ criterion: r.criterion, note: foundNote(r.note) })),
  };
  const { title, body, options, detail, brief } = unprovenCardFields([...rows, row]);
  flagCard(ctx, {
    projectId: input.projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'the builder answers' },
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    title,
    brief,
    body,
    options,
    detail,
    foldKey,
    // A later run joins the open card, so the repeat replaces what it says.
    refresh: true,
  });
  return true;
}
