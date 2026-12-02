import {
  AcceptanceChoice,
  AcceptanceVerdict,
  BatchState,
  clipText,
  EvidenceKind,
  InboxKind,
  PullRequestState,
  withBrief,
  WorkstreamState,
  type AcceptanceDetail,
  type BatchDto,
  type CardBrief,
  type InboxOption,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getBatch,
  getProject,
  getTask,
  getWorkstreamRow,
  hasCardByFoldKey,
  insertInboxItem,
  listShippedBatchIdsSince,
  listWorkstreamIdsInBatches,
  newestEvidenceOfKind,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { acceptedCriteria, criteriaOnlyBuilderCanCheck } from './card';
import { tryItStep } from './hands';

/** Where the change stands for the builder, when they are able to try it. */
export const TryItPlace = {
  /** 10db itself: the installed app holds the change. */
  Installed: 'installed',
  /** Any other project: the change is merged, and the builder opens the project to try it. */
  Landed: 'landed',
} as const;
export type TryItPlace = (typeof TryItPlace)[keyof typeof TryItPlace];

/** How long after its batch shipped a change is still looked at for a card to raise. */
export const TRY_IT_WINDOW_MS = 30 * 24 * 60 * 60_000;

/**
 * Whether 10db's own installed app holds the change a batch merged: true or false for a batch of the repository the
 * app was built from, null for any other project, whose change is in the builder's hands once it is merged.
 */
export type InstalledCheck = (batch: BatchDto) => Promise<boolean | null>;

export interface TryItDeps {
  readonly state: {
    readonly db: DbReader;
    write<T>(fn: (ctx: WriteContext) => T): T;
  };
  readonly installed: InstalledCheck;
  readonly log: { warn(fields: Record<string, unknown>, message: string): void };
}

/** The fold key that marks a run's card, so it is raised once and never again after an answer or a close. */
const tryItFoldKey = (id: WorkstreamId): string => `try-it:${id}`;

const OPTIONS: readonly InboxOption[] = [
  { label: AcceptanceChoice.Accept, description: 'It works: the work stays as it is' },
  {
    label: AcceptanceChoice.SendBack,
    description: 'Still broken: files a fix task with your note',
    needsNote: true,
  },
  { label: AcceptanceChoice.Drop, description: 'Skip: 10db stops asking about this', undo: 'no' },
];

/** What the card opens with: the change is in the builder's hands, and only they can try it. */
function tryItBrief(input: {
  readonly taskTitle: string;
  readonly place: TryItPlace;
  readonly count: number;
}): CardBrief {
  return {
    happened: clipText(
      `${input.place === TryItPlace.Installed ? 'The change is installed' : 'The change has landed'}: "${input.taskTitle}".`,
      200,
    ),
    yours: `${input.count === 1 ? 'A criterion' : 'Some criteria'} for it need a device, a sign-in or your own hands, which no lane has, so only you can try it.`,
    did: ['Checked every criterion a lane could prove.'],
    ifLeft: 'Stays here. Nothing waits on it, and what only you can check stays unchecked.',
  };
}

/** What the builder reads: that the change is in their hands, the steps to try, and the question. */
export function tryItBody(input: {
  taskTitle: string;
  projectName: string;
  place: TryItPlace;
  steps: readonly string[];
}): string {
  const opening =
    input.place === TryItPlace.Installed
      ? `The change for "${input.taskTitle}" is installed. Try it:`
      : `The change for "${input.taskTitle}" has landed. Open ${input.projectName} and try it:`;
  return [opening, ...input.steps.map((s) => `- ${s}`), '', 'Did it work?'].join('\n');
}

/** Whether the work a batch carried is out: shipped, and its pull request merged or never made. */
function landed(batch: BatchDto): boolean {
  if (batch.state !== BatchState.Shipped) return false;
  return batch.prUrl === null ? batch.pr === null : batch.pr?.state === PullRequestState.Merged;
}

/**
 * The criteria a run still owes the builder a try of, with the batch that carries the run's change (null for a run
 * delivered in place): those its last acceptance check left unproven that only the builder can check, whatever
 * else it left, that the builder has not already accepted or dropped. Null when there is nothing to ask or no card is due.
 */
function owedTry(
  db: DbReader,
  id: WorkstreamId,
): { criteria: string[]; batch: BatchDto | null } | null {
  const row = getWorkstreamRow(db, id);
  if (hasCardByFoldKey(db, row.projectId, tryItFoldKey(id))) return null;
  const evidence = newestEvidenceOfKind(db, id, EvidenceKind.Acceptance);
  if (evidence?.kind !== EvidenceKind.Acceptance || evidence.detail === null) return null;
  const read = evidence.detail;
  // A pass that sent the run back is not its last, and a row stored before the check recorded whether a Review
  // followed was acted on by the card it raised then.
  if (read.sentBack || read.reviewFollows === null) return null;
  const named = new Set(getTask(db, row.taskId).acceptanceCriteria);
  const accepted = acceptedCriteria(db, id);
  const detail: AcceptanceDetail = {
    ...read,
    criteria: read.criteria
      .filter((c) => named.has(c.criterion))
      .map((c) => (accepted.has(c.criterion) ? { ...c, verdict: AcceptanceVerdict.Met } : c)),
  };
  const criteria = criteriaOnlyBuilderCanCheck(detail, read.reviewFollows);
  if (criteria.length === 0) return null;
  if (row.batchId === null)
    return row.state === WorkstreamState.Done ? { criteria, batch: null } : null;
  const batch = getBatch(db, row.batchId);
  return landed(batch) ? { criteria, batch } : null;
}

/**
 * Raises the card that asks the builder to try a change only they can check, once it is in their hands: merged,
 * and for 10db itself installed. It reads like a person asking for a quick test, with the steps taken from the
 * criteria. One card per run, ever. The run never waits on it: it is raised after the run has landed. Returns how
 * many it raised.
 */
export async function raiseTryItCards(
  deps: TryItDeps,
  workstreamIds: readonly WorkstreamId[],
): Promise<number> {
  let raised = 0;
  for (const id of workstreamIds) {
    try {
      const owed = owedTry(deps.state.db, id);
      if (owed === null) continue;
      const installed = owed.batch === null ? null : await deps.installed(owed.batch);
      if (installed === false) continue;
      const place = installed === true ? TryItPlace.Installed : TryItPlace.Landed;
      raised += deps.state.write((ctx) => {
        const row = getWorkstreamRow(ctx.tx, id);
        if (hasCardByFoldKey(ctx.tx, row.projectId, tryItFoldKey(id))) return 0;
        const task = getTask(ctx.tx, row.taskId);
        const steps = owed.criteria.flatMap((c) => tryItStep(c) ?? []);
        if (steps.length === 0) return 0;
        const checks: AcceptanceDetail = {
          criteria: owed.criteria.map((criterion) => ({
            criterion,
            verdict: AcceptanceVerdict.Unclear,
            note: 'only you can check it',
          })),
          unasked: null,
          sentBack: false,
          reviewFollows: false,
          tryIt: true,
        };
        const detail = withBrief(
          checks,
          tryItBrief({ taskTitle: task.title, place, count: owed.criteria.length }),
          OPTIONS,
        );
        insertInboxItem(ctx, {
          projectId: row.projectId,
          kind: InboxKind.Acceptance,
          title: `Try it: ${task.title}`,
          body: tryItBody({
            taskTitle: task.title,
            projectName: getProject(ctx.tx, row.projectId).name,
            place,
            steps,
          }),
          options: [...OPTIONS],
          // Never Accept: a rule that recommended it would answer for the builder.
          recommendation: null,
          category: 'product',
          urgency: 'normal',
          detail,
          foldKey: tryItFoldKey(id),
          targets: [{ workstreamId: id, sessionId: null }],
        });
        return 1;
      });
    } catch (error) {
      deps.log.warn({ err: error, workstreamId: id }, 'could not ask the builder to try a change');
    }
  }
  return raised;
}

/** The runs of the batches that shipped within the window, for the sweeps that look for a card now due. */
export function recentlyShippedRuns(db: DbReader, nowMs: number): WorkstreamId[] {
  const since = new Date(nowMs - TRY_IT_WINDOW_MS).toISOString();
  return listWorkstreamIdsInBatches(db, listShippedBatchIdsSince(db, since));
}
