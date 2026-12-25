import {
  CheckChoice,
  WorkstreamState,
  withBrief,
  type CardBrief,
  type InboxItemDto,
  type InboxOption,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { coverageSection } from '../evals';
import { fitSentence, fitTitle } from '../inbox';
import {
  insertInboxItem,
  openItemsForWorkstream,
  updateInboxItem,
  type DbReader,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';

/** What the builder is asked to check once a gate-less task has finished its last step. */
export interface BuilderCheck {
  readonly workstreamId: WorkstreamId;
  readonly projectId: ProjectId;
  readonly baseHead: string;
  readonly head: string;
  /** Null when git was not read, which is not the same as no commits. */
  readonly commits: readonly string[] | null;
  /** Why the builder is asked again; absent on a first ask. */
  readonly reason?: string;
  /** What the eval suites the change touched have to say; the card is never raised for them alone. */
  readonly evalLines: readonly string[];
}

function commitsReady(count: number | null): string {
  if (count === null) return "10db didn't read its commits.";
  if (count === 0) return 'No commits were made.';
  return count === 1 ? '1 commit is ready.' : `${String(count)} commits are ready.`;
}

const OPTIONS: readonly InboxOption[] = [
  { label: CheckChoice.Approve, description: 'Finishes the task and ships its commits.' },
  {
    label: CheckChoice.SendBack,
    description: 'Sends the task back to the agent with your note, to fix and show you again.',
  },
];

/** What the card opens with. The row's source line names the task, so no sentence does. */
function checkBrief(check: BuilderCheck): CardBrief {
  const count = check.commits?.length ?? null;
  return {
    happened: fitSentence(
      count === null
        ? 'It finished, and 10db has no checks to run on it.'
        : count === 0
          ? 'It finished with no commits, and 10db has no checks to run on it.'
          : `Its ${count === 1 ? '1 commit is' : `${String(count)} commits are`} ready, and 10db has no checks to run on ${count === 1 ? 'it' : 'them'}.`,
    ),
    yours: 'No checks can tell whether this is what you wanted, so only you can.',
    did: ['Ran the task to the end of its steps.'],
    ifLeft: 'The task waits on its branch until you answer.',
  };
}

/** The live `check` card of a workstream, if the builder has not finished with it. */
export function liveCheckCard(db: DbReader, workstreamId: WorkstreamId): InboxItemDto | undefined {
  return openItemsForWorkstream(db, workstreamId).find((item) => item.kind === 'check');
}

function checkBody(check: BuilderCheck): string {
  return [
    ...(check.reason === undefined ? [] : [check.reason]),
    `${commitsReady(check.commits?.length ?? null)} Ship it if it looks right, or send it back with a note.`,
    ...coverageSection(check.evalLines),
  ].join('\n');
}

function checkDetail(check: BuilderCheck): Record<string, string | string[]> {
  return {
    workstreamId: check.workstreamId,
    baseHead: check.baseHead,
    head: check.head,
    commits: [...(check.commits ?? [])],
  };
}

/**
 * Asks the builder to check finished work. A workstream has at most one live check card, so a second
 * verify or a restart finds the first and raises nothing new. A card that shows an older head is
 * brought up to the head being checked, so the builder never approves work they were not shown.
 */
export function raiseBuilderCheck(ctx: WriteContext, check: BuilderCheck): InboxItemDto {
  const existing = liveCheckCard(ctx.tx, check.workstreamId);
  if (existing) {
    if (existing.detail?.['head'] === check.head) return existing;
    return updateInboxItem(ctx, existing.id, {
      body: checkBody(check),
      detail: withBrief(checkDetail(check), checkBrief(check), OPTIONS),
    });
  }
  return insertInboxItem(ctx, {
    projectId: check.projectId,
    kind: 'check',
    title: fitTitle('A task is ready for you to check'),
    body: checkBody(check),
    options: [...OPTIONS],
    recommendation: null,
    category: 'product',
    urgency: 'normal',
    detail: withBrief(checkDetail(check), checkBrief(check), OPTIONS),
    foldKey: null,
    targets: [{ workstreamId: check.workstreamId, sessionId: null }],
  });
}

/** The commits the builder was shown on the workstream's live check card. */
export function checkedCommits(db: DbReader, workstreamId: WorkstreamId): string[] {
  const commits = liveCheckCard(db, workstreamId)?.detail?.['commits'];
  return Array.isArray(commits) ? commits.filter((c) => typeof c === 'string') : [];
}

/** True while the workstream is held on its check card: no session, no lane, only the builder can move it. */
export function waitsForCheck(row: WorkstreamRow): boolean {
  return (
    row.state === WorkstreamState.Held &&
    row.currentSessionId === null &&
    row.nextAction.kind === 'builder_review'
  );
}
