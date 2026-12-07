import { McpToolName, MergeBaseResult, type BatchId, type McpToolOutputs } from '@10db/contracts';
import { getBatch } from '@10db/db';
import type { z } from 'zod';
import type { BaseHeld, BaseUpdate, BaseUpdates } from './base-update';
import type { DeliveryContext } from './context';

/** What `merge_base` answers the lane. */
export type LaneBaseMerge = z.infer<(typeof McpToolOutputs)['merge_base']>;

export interface LaneBaseMerges {
  /**
   * Brings the batch's base, as it is now, into its copy because a lane asked mid-session
   * (`decisions/2026-12-07-a-lane-merges-its-base-through-10db.md`). It is the merge a gate makes, in
   * the batch's turn among its gates, with the conflicts left as markers for the lane. No card is
   * raised about the base. Null when shutdown or a cancel stopped it.
   */
  merge(batchId: BatchId, signal: AbortSignal): Promise<LaneBaseMerge | null>;
}

const RETRY = `then call ${McpToolName.MergeBase} again with a new opId`;

const sentences = (...parts: readonly (string | null)[]): string =>
  parts.filter((part) => part !== null).join('\n\n');

const answer = (
  result: MergeBaseResult,
  instruction: string,
  files: readonly string[] = [],
): LaneBaseMerge => ({ result, files: [...files], instruction });

function heldOut({ reason, paths }: BaseHeld): LaneBaseMerge {
  const files = paths.join(', ');
  switch (reason) {
    case 'conflict':
      return answer(
        MergeBaseResult.NotMerged,
        `Both sides changed ${files} in a way git can't mark for you to resolve (such as a file one side deleted, a binary or a lockfile), so your copy is as it was. Carry on without the base's newer commits, and name these files in your handoff.`,
        paths,
      );
    case 'uncommitted':
      return answer(
        MergeBaseResult.NotMerged,
        `Uncommitted changes in ${files} are in the way. Commit them with the commit tool, or undo your change to them, ${RETRY}.`,
        paths,
      );
    case 'untracked':
      return answer(
        MergeBaseResult.NotMerged,
        `Files git doesn't track are in the way: ${files}. Don't remove or move them, since they may be the builder's. Carry on without the base's newer commits.`,
        paths,
      );
  }
}

/** The lane's answer for what the merge came to; `moved` says whether the branch's head changed. */
function answered(
  update: Exclude<BaseUpdate, { readonly kind: 'aborted' }>,
  moved: boolean,
): LaneBaseMerge {
  switch (update.kind) {
    case 'merged':
      return answer(
        MergeBaseResult.Merged,
        sentences(update.note, 'Files in your copy changed: read again any you had open.'),
      );
    case 'up_to_date':
      return answer(
        MergeBaseResult.UpToDate,
        sentences('Your copy already holds the base as it is now.', update.note),
      );
    case 'conflicted':
      // Says what the merge step's brief says (`briefing/prompts.ts` `mergeSection`).
      return answer(
        MergeBaseResult.Conflicted,
        `10db merged the base into your branch, and git's conflict markers are committed in these files: ${update.paths.join(', ')}. Edit each so both sides' work is kept, calling ${McpToolName.RequestClaim} first for any outside your claims, and commit them with the commit tool, naming every file. Never run git merge, checkout, reset or restore, and never edit a generated file by hand. If keeping both would change what either side does, call ${McpToolName.AskHuman}. Once they are committed, call ${McpToolName.MergeBase} again with a new opId: 10db regenerates what comes from your resolution and brings in anything newer.`,
        update.paths,
      );
    case 'not_merged':
      return update.held === undefined
        ? answer(
            MergeBaseResult.NotMerged,
            sentences(
              "10db couldn't bring the base in. Its note, worded as for a gate, says why:",
              update.note,
            ),
          )
        : heldOut(update.held);
    case 'install_broken':
    case 'uncarried':
    case 'unregenerated':
      return answer(moved ? MergeBaseResult.Merged : MergeBaseResult.NotMerged, update.note);
  }
}

export function createLaneBaseMerges(
  ctx: DeliveryContext,
  updates: Pick<BaseUpdates, 'gate' | 'beforeGate'>,
): LaneBaseMerges {
  async function run(batchId: BatchId, signal: AbortSignal): Promise<LaneBaseMerge | null> {
    const path = getBatch(ctx.state.db, batchId).worktreePath;
    if (path === null)
      return answer(
        MergeBaseResult.NotMerged,
        "This task works in the builder's own folder, which 10db never merges into. Carry on with what it holds, and if the work you need isn't there, say so in your handoff.",
      );
    // A merge over half-made edits would install and regenerate from them.
    const changed = await ctx.git.changedPaths(path);
    if (changed.length > 0)
      return answer(
        MergeBaseResult.NotMerged,
        `Your copy has uncommitted changes, so 10db merged nothing. Commit your work with the commit tool and remove your own scratch files, ${RETRY}. Leave files that aren't yours: if only those are left, carry on without the base and say so in your handoff.`,
        changed,
      );
    const before = await ctx.git.head(path);
    const bringIn = (): Promise<BaseUpdate> =>
      updates.beforeGate(batchId, signal, { inSession: true, forLane: true });
    const first = await bringIn();
    // A merge that only closed an earlier conflict's resolution leaves the base's newer commits out,
    // so a merge is followed by a second look.
    const second = first.kind === 'merged' ? await bringIn() : null;
    const last = second === null || second.kind === 'up_to_date' ? first : second;
    if (last.kind === 'aborted') return null;
    const told = answered(last, (await ctx.git.head(path)) !== before);
    return last === first || first.kind !== 'merged'
      ? told
      : { ...told, instruction: sentences(first.note, told.instruction) };
  }

  return {
    merge: (batchId, signal) => updates.gate(batchId, signal, () => run(batchId, signal)),
  };
}
