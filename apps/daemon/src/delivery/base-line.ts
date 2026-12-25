import { BaseVerdict, type ProjectId } from '@10db/contracts';
import { listBaseGateVerdicts, type BaseGateVerdictRow, type DbReader } from '@10db/db';
import type { Git } from '../git';
import type { BaseLineRecord, GateFailureInput } from './gate-failure-class';

/**
 * Reads what `classifyGateFailure` takes of a project's base line: the records of its gate command that
 * `tip` holds, and the git facts about them, resolved here so the classifier stays synchronous. The caller
 * picks `tip` and the run's own commits by placement:
 * - a shared folder (no batch, or a batch with no worktree): `tip` is the checkout's HEAD, and the run's own
 *   commits are `runCommits` from the row's `baseHead`, which does not bound the line;
 * - a worktree batch, or a copy's task gate: `tip` is `batch.baseSha`, and the run has no commits on the
 *   line;
 * - a copy's landing gate is never classified: it starts no fix, so it holds nothing.
 *
 * A line is every commit `tip` holds, read with one `git rev-list`. `mayHaveBrought` of a red record is the
 * commits it holds that no green record on the line holds, and is read only for the red records that hold
 * one of the failing `keys`.
 */
export interface BaseLineInput {
  readonly git: Pick<Git, 'reachableCommits' | 'isAncestor'>;
  readonly db: DbReader;
  readonly repo: string;
  readonly projectId: ProjectId;
  readonly gateCommand: string;
  readonly tip: string;
  /** The failing gate's keys. */
  readonly keys: readonly string[];
  /** A record the caller is about to write, read with the stored ones. */
  readonly unsaved?: Pick<BaseGateVerdictRow, 'commitSha' | 'verdict' | 'keys'> | null;
}

export type BaseLine = Pick<GateFailureInput, 'records' | 'mayHaveBrought' | 'holds'>;

export async function readBaseLine(input: BaseLineInput): Promise<BaseLine> {
  const { git, repo } = input;
  const line = new Set(await git.reachableCommits(repo, input.tip));
  const stored = listBaseGateVerdicts(input.db, input.projectId, input.gateCommand);
  const records: BaseLineRecord[] = [...(input.unsaved ? [input.unsaved] : []), ...stored]
    .filter((row) => line.has(row.commitSha))
    .map((row) => ({ commit: row.commitSha, verdict: row.verdict, keys: row.keys }));

  const greens = [
    ...new Set(
      records.filter((r) => r.verdict === BaseVerdict.Green).map((record) => record.commit),
    ),
  ];
  const reds = [
    ...new Set(
      records
        .filter((r) => r.verdict === BaseVerdict.Red && r.keys.some((k) => input.keys.includes(k)))
        .map((record) => record.commit),
    ),
  ];

  const brought = new Map<string, ReadonlySet<string>>();
  for (const commit of reds)
    brought.set(commit, new Set(await git.reachableCommits(repo, commit, greens)));

  const ancestry = new Map<string, boolean>();
  const pair = (tip: string, ancestor: string) => `${tip}\0${ancestor}`;
  for (const red of reds)
    for (const { commit } of records) {
      if (commit === red || ancestry.has(pair(commit, red))) continue;
      ancestry.set(pair(commit, red), await git.isAncestor(repo, red, commit));
    }

  return {
    records,
    // A record this was not read for holds none of the failing keys, so the classifier never asks.
    mayHaveBrought: (record) => brought.get(record.commit) ?? new Set([record.commit]),
    holds: (tip, ancestor) => tip === ancestor || ancestry.get(pair(tip, ancestor)) === true,
  };
}
