import { BaseVerdict, VerdictSource, type EvidenceId, type ProjectId } from '@10db/contracts';
import {
  getBatch,
  recordBaseGateVerdict,
  type DbReader,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import type { Git } from '../git';
import { readBaseLine } from './base-line';
import { classifyGateFailure, type GateFailureVerdict } from './gate-failure-class';
import { gateFailureKeys } from './gate-failure-keys';
import { readGateFailures } from './gate-failures';

/**
 * Where a gate's base line is (`specs/2026-11-26-base-red-gate-waits-for-the-base-design.md` §4): in the
 * project's shared folder its tip is the checkout's HEAD; in a worktree or copy it is `batch.baseSha`.
 */
export interface GatedBase {
  /** The gate ran in the project's own checkout. */
  readonly shared: boolean;
  /** The tip of the base line: what a hold's `heldAt` is and where (i) and (iv) record. */
  readonly tip: string;
  /** The branch the run's base is: the card's branch. */
  readonly branch: string;
}

type BaseGit = Pick<
  Git,
  'reachableCommits' | 'isAncestor' | 'currentBranch' | 'changedPaths' | 'commitTimeOf'
>;

/** The base line of the gate the run just ran at `head` in `checkout`; null when it can't be placed. */
export async function gatedBaseOf(
  db: DbReader,
  git: BaseGit,
  row: WorkstreamRow,
  repoPath: string,
  checkout: string,
  head: string,
): Promise<GatedBase | null> {
  const batch = row.batchId === null ? null : getBatch(db, row.batchId);
  if (checkout === repoPath) {
    const branch = row.branch ?? batch?.branch ?? (await git.currentBranch(repoPath));
    return branch === null ? null : { shared: true, tip: head, branch };
  }
  const tip = batch?.baseSha ?? null;
  if (batch === null || tip === null) return null;
  return { shared: false, tip, branch: batch.baseBranch };
}

/** A failed gate sorted against its base line, with the keys it failed on. */
export interface JudgedFailure {
  readonly keys: readonly string[];
  readonly verdict: GateFailureVerdict;
}

/**
 * Reads a failed gate's keys and sorts them against the records of its base line, before this gate writes
 * any. In a shared folder the run's own commits are `ownCommits`; a worktree's base line holds none of them.
 */
export async function judgeGateFailure(input: {
  readonly db: DbReader;
  readonly git: BaseGit;
  readonly projectId: ProjectId;
  readonly gateCommand: string;
  readonly checkout: string;
  readonly base: GatedBase;
  readonly tail: string;
  readonly exitCode: number;
  readonly ownCommits: readonly string[];
  readonly changedFiles: readonly string[];
}): Promise<JudgedFailure> {
  const keys = gateFailureKeys(await readGateFailures(input.checkout, input.tail), input.exitCode);
  const line = await readBaseLine({
    git: input.git,
    db: input.db,
    repo: input.checkout,
    projectId: input.projectId,
    gateCommand: input.gateCommand,
    tip: input.base.tip,
    keys,
  });
  const verdict = classifyGateFailure({
    keys,
    ...line,
    ownCommits: new Set(input.base.shared ? input.ownCommits : []),
    changedFiles: input.changedFiles,
  });
  return { keys, verdict };
}

/** A base verdict to record, once its commit's date is read. */
export interface BaseVerdictWrite {
  readonly projectId: ProjectId;
  readonly gateCommand: string;
  readonly commit: string;
  readonly committedAt: string;
  readonly verdict: BaseVerdict;
  readonly keys: readonly string[];
  readonly source: VerdictSource;
}

/**
 * What a finished gate says of its base, as §3 lets it: in a shared folder on a clean tree (i), its verdict
 * at HEAD; in a worktree or copy, only a held run's gate in its turn (iv), at `batch.baseSha`. Null when it
 * says nothing: a dirty shared tree tested more than the commit, and any other worktree gate tests the run's
 * own work too. A red verdict of a turn is written only when it was held again, with the keys it was held on.
 */
export async function baseVerdictOf(input: {
  readonly git: BaseGit;
  readonly checkout: string;
  readonly projectId: ProjectId;
  readonly gateCommand: string;
  readonly base: GatedBase;
  readonly turn: boolean;
  readonly passed: boolean;
  /** The failing keys: all of them in a shared folder, the hold's for a turn held again; null otherwise. */
  readonly redKeys: readonly string[] | null;
}): Promise<BaseVerdictWrite | null> {
  const { base } = input;
  if (!input.passed && input.redKeys === null) return null;
  if (base.shared) {
    if ((await input.git.changedPaths(input.checkout)).length > 0) return null;
  } else if (!input.turn) return null;
  const committedAt = await input.git.commitTimeOf(input.checkout, base.tip);
  if (committedAt === null) return null;
  return {
    projectId: input.projectId,
    gateCommand: input.gateCommand,
    commit: base.tip,
    committedAt,
    verdict: input.passed ? BaseVerdict.Green : BaseVerdict.Red,
    keys: input.passed ? [] : (input.redKeys ?? []),
    source: base.shared ? VerdictSource.Gate : VerdictSource.HeldRun,
  };
}

/** Records `write` with the gate's evidence, in the caller's write. */
export function recordBaseVerdict(
  ctx: WriteContext,
  write: BaseVerdictWrite | null,
  evidenceId: EvidenceId,
): void {
  if (write !== null) recordBaseGateVerdict(ctx, { ...write, evidenceId });
}
