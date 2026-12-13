import { createHash } from 'node:crypto';
import {
  BatchId,
  BatchState,
  NotFoundError,
  PullRequestState,
  type BatchDto,
  type RequiredChecksDto,
} from '@10db/contracts';
import {
  clearBatchNotice,
  getAppSetting,
  getBatch,
  getProject,
  setAppSetting,
  setBatchNotice,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { ciFailureCause } from './ci-failure-cause';
import { ciFixesOf } from './ci-stop';
import { ghCall, networkCall, type DeliveryContext } from './context';
import {
  NOTICE_KEY,
  waitingOnFixNotice,
  waitingOnFixRecord,
  type SharedFixWait,
  type WaitingOnFixRecord,
} from './notices';

// One check failing for one cause on several pull requests of a base branch is fixed on one of them,
// the lead. The others wait for the lead to merge and then take the fix from the base.

/** How long a pull request waits on a fix it does not carry before the failure is its own to fix. */
export const SHARED_FIX_WAIT_MS = 3 * 60 * 60_000;
/** How long a fix is remembered: a merged lead's can still be taken from the base until then. */
const REMEMBERED_MS = 24 * 60 * 60_000;

const SharedFixes = z.array(
  z.object({
    lead: BatchId,
    /** The cause (`ciFailureCause`) of each check the lead's fix is for. */
    causes: z.record(z.string(), z.string()),
    at: z.number(),
  }),
);

/** The app setting holding the CI fixes under way for one base branch of a project. */
function sharedFixKey(root: BatchDto): string {
  const hash = createHash('sha256')
    .update(`${root.repo ?? ''}\0${root.baseBranch}`)
    .digest('hex')
    .slice(0, 16);
  return `ci_shared_fix.${root.projectId}.${hash}`;
}

function readSharedFixes(db: DbReader, root: BatchDto): z.infer<typeof SharedFixes> {
  // Read from the database: parsed, as at every boundary.
  const stored = SharedFixes.safeParse(getAppSetting(db, sharedFixKey(root)));
  return stored.success ? stored.data : [];
}

/** A failing job, and its log when it was read. */
export interface ReadJob {
  readonly name: string;
  /** The required check this job failed behind. */
  readonly reportedBy?: string;
  readonly log: string | null;
}

/**
 * The cause of each required check's failure, from its own log and those of the jobs that failed
 * behind it. A job whose log was not read leaves the cause unknown.
 */
export function causesByCheck(jobs: readonly ReadJob[]): Map<string, string> {
  const byCheck = new Map<string, (string | null)[]>();
  for (const job of jobs) {
    const check = job.reportedBy ?? job.name;
    byCheck.set(check, [...(byCheck.get(check) ?? []), job.log]);
  }
  const causes = new Map<string, string>();
  for (const [check, logs] of byCheck) {
    if (!logs.every((log): log is string => log !== null)) continue;
    const cause = ciFailureCause(logs);
    if (cause !== null) causes.set(check, cause);
  }
  return causes;
}

/** The batch, or undefined once it is gone: a stored lead can outlive its row. */
export function findBatch(db: DbReader, id: BatchId): BatchDto | undefined {
  try {
    return getBatch(db, id);
  } catch (error) {
    if (error instanceof NotFoundError) return undefined;
    throw error;
  }
}

/** Whether `from` waits on `target`, itself or through the leads it waits on. */
function waitsOn(
  db: DbReader,
  from: BatchDto,
  target: BatchId,
  seen = new Set<BatchId>(),
): boolean {
  seen.add(from.id);
  return waitingOnFixRecord(from.notices).waits.some(({ lead }) => {
    if (lead === target) return true;
    const next = findBatch(db, lead);
    return next !== undefined && !seen.has(lead) && waitsOn(db, next, target, seen);
  });
}

/**
 * The checks of `causes` that another pull request already has a fix for, each with that lead. A lead
 * counts while it has merged, or is open, still fixing and its fix is recent; never one this pull
 * request gave up on, or one that waits on this pull request.
 */
export function sharedLeads(
  db: DbReader,
  root: BatchDto,
  causes: ReadonlyMap<string, string>,
  now: number,
): Map<string, BatchId> {
  const fixes = readSharedFixes(db, root);
  const leads = new Map<string, BatchId>();
  if (fixes.length === 0) return leads;
  const { gaveUp } = waitingOnFixRecord(getBatch(db, root.id).notices);
  for (const [check, cause] of causes) {
    const found = fixes.find((fix) => {
      if (fix.causes[check] !== cause || fix.lead === root.id || gaveUp.includes(fix.lead))
        return false;
      const lead = findBatch(db, fix.lead);
      if (lead === undefined || now - fix.at >= REMEMBERED_MS) return false;
      if (lead.pr?.state === PullRequestState.Merged) return true;
      return (
        lead.pr?.state !== PullRequestState.Closed &&
        lead.ciStopped === null &&
        now - fix.at < SHARED_FIX_WAIT_MS &&
        !waitsOn(db, lead, root.id)
      );
    });
    if (found !== undefined) leads.set(check, found.lead);
  }
  return leads;
}

/** Stores the batch's wait with its notice, or takes the notice off when there is nothing to keep. */
function storeWaiting(w: WriteContext, root: BatchDto, record: WaitingOnFixRecord): void {
  if (record.waits.length === 0 && record.gaveUp.length === 0) {
    clearBatchNotice(w, root.id, NOTICE_KEY.checksWaitingOnFix);
    return;
  }
  const fixes = [...new Set(record.waits.map((wait) => getBatch(w.tx, wait.lead).prUrl))];
  setBatchNotice(
    w,
    root.id,
    waitingOnFixNotice(
      record,
      fixes.filter((url) => url !== null),
    ),
  );
}

/** Records that the pull request leaves each check of `leads` to that lead. */
export function waitForLeads(
  w: WriteContext,
  root: BatchDto,
  leads: ReadonlyMap<string, BatchId>,
  now: number,
): void {
  if (leads.size === 0) return;
  const was = waitingOnFixRecord(getBatch(w.tx, root.id).notices);
  const added: SharedFixWait[] = [...leads].map(([check, lead]) => ({
    check,
    lead,
    since: now,
    askedHead: null,
  }));
  storeWaiting(w, root, {
    waits: [...was.waits.filter((wait) => !leads.has(wait.check)), ...added],
    gaveUp: was.gaveUp,
  });
}

/** Records that the pull request leads the fix of these causes, dropping fixes no longer remembered. */
export function leadSharedFix(
  w: WriteContext,
  root: BatchDto,
  causes: ReadonlyMap<string, string>,
  now: number,
): void {
  if (causes.size === 0) return;
  const kept = readSharedFixes(w.tx, root).filter((fix) => now - fix.at < REMEMBERED_MS);
  const own = kept.find((fix) => fix.lead === root.id);
  setAppSetting(w, sharedFixKey(root), [
    ...kept.filter((fix) => fix.lead !== root.id),
    { lead: root.id, causes: { ...own?.causes, ...Object.fromEntries(causes) }, at: now },
  ]);
}

/**
 * Whether the head already has the merge of the lead's pull request: bringing the base in would then
 * change nothing for the checks. False when git or GitHub can't say.
 */
async function headHoldsFix(
  ctx: DeliveryContext,
  root: BatchDto,
  head: string,
  lead: BatchDto,
  signal: AbortSignal,
): Promise<boolean> {
  if (head === '' || root.repo === null || lead.prUrl === null) return false;
  const status = await ctx.gh.prStatus({ repo: root.repo, ref: lead.prUrl }, ghCall(ctx, signal));
  const merge = status?.mergeSha;
  if (merge === undefined || merge === null) return false;
  const main = getProject(ctx.state.db, root.projectId).repoPath;
  try {
    return await ctx.git.operation(async () => {
      // The builder's Update branch makes a head on GitHub that is not here yet.
      if (!(await ctx.git.hasCommit(main, head)))
        await ctx.git.fetchCommit(main, head, networkCall(ctx, signal));
      return (
        (await ctx.git.hasCommit(main, merge)) && (await ctx.git.isAncestor(main, merge, head))
      );
    });
  } catch (error) {
    if (signal.aborted) throw error;
    ctx.logger.warn(
      { batchId: root.id, lead: lead.id, err: error instanceof Error ? error.message : error },
      "could not tell whether the head holds another pull request's fix",
    );
    return false;
  }
}

/**
 * Moves the pull request's waits on, and returns the checks it still leaves to another's fix. A wait
 * ends when its check no longer fails; once the lead merges, the base is asked into this pull request
 * (`askNewHead`, false when nothing could be asked yet). It gives up on a lead that closed or stopped
 * fixing, after `SHARED_FIX_WAIT_MS`, when the head already holds the merged fix, or when the head
 * with the base still fails the check. The time bound waits while the lead has merged and the pull
 * request is held for its turn in the landing line (`heldForTurn`): that turn brings the fix.
 */
export async function followSharedFix(input: {
  readonly ctx: DeliveryContext;
  readonly root: BatchDto;
  readonly head: string;
  readonly required: RequiredChecksDto;
  readonly now: number;
  readonly heldForTurn: boolean;
  readonly askNewHead: () => Promise<boolean>;
  readonly signal: AbortSignal;
}): Promise<ReadonlySet<string>> {
  const { ctx, root, head, required, now, signal } = input;
  const db = ctx.state.db;
  const was = waitingOnFixRecord(getBatch(db, root.id).notices);
  if (was.waits.length === 0) return new Set();
  const unsettled = new Set(
    [...required.failing, ...required.pending, ...required.cancelled].map((job) => job.name),
  );
  const fixing = ciFixesOf(db, root).some(
    (fix) =>
      fix.state === BatchState.Cutting ||
      fix.state === BatchState.Open ||
      fix.state === BatchState.Shipping,
  );
  const waits: SharedFixWait[] = [];
  const gaveUp = new Set(was.gaveUp);
  let asked: boolean | null = null;
  for (const wait of was.waits) {
    if (!unsettled.has(wait.check)) continue;
    const lead = findBatch(db, wait.lead);
    const merged = lead?.pr?.state === PullRequestState.Merged;
    const failsWithBase =
      wait.askedHead !== null &&
      wait.askedHead !== head &&
      required.failing.some((job) => job.name === wait.check);
    if (
      lead === undefined ||
      lead.pr?.state === PullRequestState.Closed ||
      (!merged && lead.ciStopped !== null) ||
      (now - wait.since >= SHARED_FIX_WAIT_MS && !(merged && input.heldForTurn)) ||
      failsWithBase ||
      (merged && wait.askedHead === null && (await headHoldsFix(ctx, root, head, lead, signal)))
    ) {
      gaveUp.add(wait.lead);
      continue;
    }
    // A fix of this pull request's own is on its branch: the base waits for it to end.
    if (merged && wait.askedHead === null && !fixing) {
      asked ??= await input.askNewHead();
      if (asked) {
        waits.push({ ...wait, askedHead: head, since: now });
        continue;
      }
    }
    waits.push(wait);
  }
  const next: WaitingOnFixRecord = { waits, gaveUp: [...gaveUp] };
  if (JSON.stringify(next) !== JSON.stringify(was))
    ctx.state.write((w) => {
      storeWaiting(w, root, next);
    });
  return new Set(waits.map((wait) => wait.check));
}

/** Forgets the batch's waits: its checks passed, or its pull request is no longer open. */
export function endSharedFixWaits(ctx: DeliveryContext, root: BatchDto): void {
  if (!getBatch(ctx.state.db, root.id).notices.some((n) => n.key === NOTICE_KEY.checksWaitingOnFix))
    return;
  ctx.state.write((w) => {
    clearBatchNotice(w, root.id, NOTICE_KEY.checksWaitingOnFix);
  });
}
