import { WorkstreamFailure, WorkstreamState, type WorkstreamId } from '@10db/contracts';
import {
  getTask,
  getWorkstreamRow,
  latestHandoffForStep,
  listSessions,
  listWorkstreamPlaces,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import type { Git } from '../git';
import type { Logger } from '../log';
import { lastFailedGate, readStoppedRun } from '../team';
import { checkoutOf } from './checkout';
import { committedByRun, diffOfRanges, ownWork } from './run-commits';
import type { StopFacts } from './stopped-run-diagnosis';

/** About 15,000 tokens of diff: enough for all but the largest runs. */
const DIFF_MAX_BYTES = 60_000;
const COMMITS_LISTED = 60;
const FILES_LISTED = 150;
const ELSEWHERE_LISTED = 20;
/** A failed check says what went wrong at the end of its output. */
const OUTPUT_MAX = 6_000;

type RunWork = Pick<StopFacts, 'commits' | 'files' | 'diff'> & { readonly shas: readonly string[] };

/** The run's commits, its files and its diff, with the files its reviews named first. */
async function workOf(
  deps: { readonly db: DbReader; readonly git: Git },
  id: WorkstreamId,
  named: ReadonlySet<string>,
): Promise<RunWork> {
  const row = getWorkstreamRow(deps.db, id);
  const checkout = checkoutOf(deps.db, row);
  if (row.baseHead === null) return { commits: [], files: [], diff: '', shas: [] };
  const own = await ownWork(deps, row, checkout, row.baseHead);
  const whole = await diffOfRanges(deps.git, checkout, own.ranges, DIFF_MAX_BYTES);
  const files = whole.files.map((f) => f.path);
  const first = files.filter((path) => named.has(path));
  // Cut for length, the whole diff may leave out the very files the findings are about.
  const parts =
    !whole.truncated || first.length === 0
      ? [whole.diff]
      : await (async () => {
          const about = await diffOfRanges(deps.git, checkout, own.ranges, DIFF_MAX_BYTES, {
            only: first,
          });
          const left = DIFF_MAX_BYTES - Buffer.byteLength(about.diff, 'utf8');
          return [
            about.diff,
            '[the rest of the diff, cut for length]',
            whole.diff.slice(0, Math.max(left, 0)),
          ];
        })();
  const messages = new Map<string, string>();
  for (const range of own.ranges)
    for (const commit of await deps.git.commitMessagesSince(checkout, range.base, range.head))
      messages.set(commit.sha, commit.message.split('\n')[0] ?? '');
  return {
    commits: own.commits
      .slice(-COMMITS_LISTED)
      .map((sha) => `${sha.slice(0, 10)} ${messages.get(sha) ?? ''}`.trim()),
    files: whole.files
      .slice(0, FILES_LISTED)
      .map((f) => `${f.path} +${String(f.added ?? '?')} -${String(f.removed ?? '?')}`),
    diff: parts.join('\n'),
    shas: own.commits,
  };
}

/** What stopped the run, in the words of the check, the hand-off or the folder that did; null for a review's stop. */
function evidenceOf(db: DbReader, row: WorkstreamRow): string | null {
  if (row.failureKind === WorkstreamFailure.GateFailed)
    return lastFailedGate(db, row.id)?.summary.slice(-OUTPUT_MAX) ?? null;
  if (row.failureKind === WorkstreamFailure.RetryLimit)
    return row.nextAction.kind === 'uncommitted' || row.nextAction.kind === 'merge'
      ? row.nextAction.paths.slice(0, FILES_LISTED).join('\n')
      : null;
  const handoff =
    row.failureKind === WorkstreamFailure.HandoffLoop ? latestHandoffForStep(db, row) : null;
  if (handoff === null) return null;
  const { continuity, progress, validation } = handoff.content;
  const lines = (items: readonly string[]): string[] => items.map((item) => `- ${item}`);
  return [
    'In its way:',
    ...lines([...continuity.blockers, ...validation.environmentProblems]),
    'What it left to do:',
    ...lines([...progress.notDone, progress.nextAction]),
  ]
    .join('\n')
    .slice(0, OUTPUT_MAX);
}

/** What the diagnosis of a stopped run is read from. A read of git that fails leaves its part empty. */
export async function readStopFacts(
  deps: { readonly db: DbReader; readonly git: Git; readonly logger: Logger },
  id: WorkstreamId,
): Promise<StopFacts> {
  const { db, git } = deps;
  const row = getWorkstreamRow(db, id);
  const task = getTask(db, row.taskId);
  const orNone =
    <T>(none: T) =>
    (error: unknown): T => {
      deps.logger.warn(
        { err: error, workstreamId: id },
        'a stopped run was read without its git facts',
      );
      return none;
    };
  const named = new Set(
    row.steps.flatMap((step) =>
      [...step.earlier, ...(step.result ? [step.result] : [])].flatMap((result) =>
        (result.findings ?? []).flatMap((f) => f.location?.split(':')[0] ?? []),
      ),
    ),
  );
  const work = await workOf(deps, id, named).catch(
    orNone<RunWork>({ commits: [], files: [], diff: '', shas: [] }),
  );
  // What an earlier run of the task committed and never finished is not the work done elsewhere.
  const own = new Set([
    ...work.shas,
    ...listWorkstreamPlaces(db, { projectId: row.projectId })
      .filter((run) => run.taskId === row.taskId && run.state !== WorkstreamState.Done)
      .flatMap((run) => [...committedByRun(db, getWorkstreamRow(db, run.id))]),
  ]);
  const elsewhere =
    task.external == null
      ? []
      : await git
          .commitsNaming(checkoutOf(db, row), task.external.id, ELSEWHERE_LISTED)
          .catch(orNone<{ sha: string; line: string }[]>([]));
  return {
    title: task.title,
    why: task.why,
    description: task.description,
    criteria: task.acceptanceCriteria,
    rigor: task.effectiveRigor,
    kind: row.failureKind,
    reason: row.failureReason ?? 'not recorded',
    evidence: evidenceOf(db, row),
    steps: row.steps,
    sessions: listSessions(db, id).map((s) => ({
      model: s.model,
      effort: s.effort,
      minutes:
        s.endedAt === null
          ? null
          : Math.round((Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 60_000),
      ended: s.exitReason,
    })),
    tries: (readStoppedRun(db, id)?.tries ?? []).map(
      (tried) => `- ${tried.at}: ${tried.move}, because: ${tried.why}`,
    ),
    commits: work.commits,
    files: work.files,
    diff: work.diff,
    elsewhere: elsewhere.filter((c) => !own.has(c.sha)).map((c) => c.line),
  };
}
