import { normalize } from 'node:path';
import {
  ClaimKind,
  InvalidError,
  McpToolName,
  type McpToolOutputs,
  type WorkstreamId,
} from '@10db/contracts';
import {
  claimHolder,
  copyHazardNames,
  getProject,
  getTask,
  getTaskStartDirt,
  getWorkstreamRow,
  passHoldingTask,
  type DbReader,
} from '@10db/db';
import type { z } from 'zod';
import { checkoutOf, claimScopeOf, laneBranchOf } from '../delivery';
import type { Git } from '../git';
import { classifyPath, hasGitPart, resolveInRepoReadings } from '../guard';

type Restored = z.output<(typeof McpToolOutputs)['restore_committed']>;
type Refusal = Restored['refused'][number];

const NOT_ONE_FILE =
  'it is not one file inside your copy (a link, a .git path or a path outside the repository); name the file itself.';
const NOT_A_HAZARD =
  'it is in no hazard: edit it within your claims, or call request_claim for its area.';
const NOT_CHANGED =
  'nothing to put back: it is as last committed, or git ignores it, or it is a folder (name each file).';
const SECRET = 'it is a secret file, which 10db never writes.';
const CHANGED_WHILE_CHECKED = `it changed while 10db checked it: call ${McpToolName.RestoreCommitted} again with a new opId.`;

/** Why a path the task's start-dirt record names is not the run's to put back. */
function notTheRunsOwn(entry: { readonly handedBy?: unknown; readonly leftBy?: unknown }): string {
  if (entry.handedBy !== undefined)
    return 'another task left this edit uncommitted when its claim was handed to yours: it is that task’s, so leave it as it is.';
  if (entry.leftBy !== undefined)
    return 'your task named it as someone else’s edit: leave it as it is.';
  return 'it held changes when your task started, so they may be the builder’s or another task’s: leave it as it is.';
}

/**
 * What the lane's own commits made of `path`, when they changed it: its blob at the lane branch's tip
 * (null: they removed it) and at HEAD. Null when they never touched it. The tip holds every other path
 * as the base had it when the lane branch started, which goes stale as the base moves, so only a path
 * that differs between the tip and where the branch left the base is the lane's.
 */
async function laneCommitted(
  git: Git,
  checkout: string,
  lane: { readonly tip: string; readonly fork: string | null; readonly head: string },
  path: string,
): Promise<{ readonly blob: string | null; readonly atHead: string | null } | null> {
  const blob = await git.blobAt(checkout, lane.tip, path);
  const atFork = lane.fork === null ? null : await git.blobAt(checkout, lane.fork, path);
  if (blob === atFork) return null;
  return { blob, atHead: await git.blobAt(checkout, lane.head, path) };
}

/**
 * Puts the named hazard files of a lane's own copy back as last committed, with no claim needed: an
 * undo of the run's own change, so a hazard it wrote by mistake (a migration journal) cannot block the
 * claim that needs it clean. Only what it can tell is the run's own: a file of a hazard nobody else in
 * the same checkout holds, not dirty when the task started or handed with a claim, and changed from
 * its source. The source is chosen per path: the lane branch's tip for a file the lane's own commits
 * changed, else HEAD, so no new content and no stale copy of the base reaches a hazard path. Refusals
 * are results, not errors.
 */
export async function restoreCommitted(
  deps: { readonly db: DbReader; readonly git: Git },
  workstreamId: WorkstreamId,
  paths: readonly string[],
): Promise<Restored> {
  const { db, git } = deps;
  const row = getWorkstreamRow(db, workstreamId);
  const task = getTask(db, row.taskId);
  if (passHoldingTask(db, task))
    throw new InvalidError(
      `A page open in the UI Workbench keeps its work at its own ref, so ${McpToolName.RestoreCommitted} cannot tell what it last committed. Ask the builder with ask_human to put the file back.`,
    );
  const project = getProject(db, row.projectId);
  const checkout = checkoutOf(db, row);
  const lane = laneBranchOf(row);
  const head = await git.head(checkout);
  const tip = lane === null ? null : await git.branchTip(checkout, lane.lane);
  const ownLane =
    tip === null ? null : { tip, fork: await git.mergeBase(checkout, tip, head), head };
  const startDirt = new Map((getTaskStartDirt(db, task.id) ?? []).map((e) => [e.path, e]));
  const areaScope = claimScopeOf(db, row);
  const copyHazards = copyHazardNames(project);

  const refused: Refusal[] = [];
  const candidates: string[] = [];
  for (const path of new Set(paths)) {
    const where = resolveInRepoReadings(checkout, path);
    const [rel] = where.inside ? where.rels : [];
    if (
      !where.inside ||
      where.rels.length !== 1 ||
      rel === undefined ||
      rel !== normalize(path) ||
      hasGitPart(rel)
    ) {
      refused.push({ path, reason: NOT_ONE_FILE });
      continue;
    }
    const { hazards } = classifyPath(rel, project.areas, project.hazards);
    if (hazards.length === 0) {
      refused.push({ path, reason: NOT_A_HAZARD });
      continue;
    }
    const dirt = startDirt.get(rel);
    if (dirt !== undefined) {
      refused.push({ path, reason: notTheRunsOwn(dirt) });
      continue;
    }
    const heldHere = hazards.find((name) => {
      const holder = claimHolder(db, {
        projectId: project.id,
        request: { kind: ClaimKind.Hazard, name },
        copyHazards,
        ...(areaScope ? { areaScope } : {}),
      });
      return (
        holder !== null &&
        holder !== workstreamId &&
        checkoutOf(db, getWorkstreamRow(db, holder)) === checkout
      );
    });
    if (heldHere !== undefined) {
      refused.push({
        path,
        reason: `another task in this checkout holds the "${heldHere}" hazard, so the change may be its: leave it as it is.`,
      });
      continue;
    }
    candidates.push(rel);
  }

  const secret = new Set(
    candidates.length === 0 ? [] : await git.secretPaths(checkout, candidates),
  );
  // Differs from HEAD and git does not ignore it.
  const changedFromHead = new Set(
    candidates.length === 0 ? [] : await git.changedPaths(checkout, candidates),
  );
  const judged: {
    readonly rel: string;
    readonly own: Awaited<ReturnType<typeof laneCommitted>>;
  }[] = [];
  for (const rel of candidates) {
    if (secret.has(rel)) {
      refused.push({ path: rel, reason: SECRET });
      continue;
    }
    const own = ownLane === null ? null : await laneCommitted(git, checkout, ownLane, rel);
    if (own === null && !changedFromHead.has(rel)) {
      refused.push({ path: rel, reason: NOT_CHANGED });
      continue;
    }
    judged.push({ rel, own });
  }
  // Hashing a file writes its content into the object store, which a lane can read: a secret is never
  // hashed, and neither is a file git ignores that the lane's commits never held.
  const toHash = judged.map((e) => e.rel);
  const onDisk = new Map(
    (toHash.length === 0 ? [] : await git.hashOnDisk(checkout, toHash)).map((e) => [
      e.path,
      e.blob,
    ]),
  );
  const restorable: { readonly path: string; readonly from: string }[] = [];
  for (const { rel, own } of judged) {
    if (ownLane === null || own === null) {
      if (changedFromHead.has(rel)) restorable.push({ path: rel, from: head });
      else refused.push({ path: rel, reason: NOT_CHANGED });
      continue;
    }
    // A file the lane's commit removed is taken away again only when git tracks it at HEAD or lists it
    // as untracked: one git ignores is never removed.
    const differs = (onDisk.get(rel) ?? null) !== own.blob;
    const removable = own.blob !== null || own.atHead !== null || changedFromHead.has(rel);
    if (differs && removable) restorable.push({ path: rel, from: ownLane.tip });
    else refused.push({ path: rel, reason: NOT_CHANGED });
  }

  let restored: string[] = [];
  if (restorable.length > 0) {
    const done = await git.restoreFiles(
      checkout,
      restorable,
      restorable.map((e) => ({ path: e.path, blob: onDisk.get(e.path) ?? null })),
    );
    restored = [...done.written];
    for (const rel of done.left) refused.push({ path: rel, reason: CHANGED_WHILE_CHECKED });
  }

  const instruction =
    restored.length === 0
      ? `Nothing was put back; each refusal says why. Call ${McpToolName.RestoreCommitted} again with a new opId once you have fixed what it names.`
      : `Put back as last committed: ${restored.join(', ')}. Call ${McpToolName.RequestClaim} again with the same opId if it was refused because these files were changed.`;
  return { restored, refused, instruction };
}
