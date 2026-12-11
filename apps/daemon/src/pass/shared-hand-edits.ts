import { AreaRole, type PassId, type TaskId } from '@10db/contracts';
import { listSharedChanges, passAreasOf } from '@10db/db';
import { z } from 'zod';
import { accountedAt } from '../watcher';
import type { FileChange, PassTaskPlace, PassWorkDeps } from './kept-work';
import { sharedPathOf } from './shared-hold';

// Workbench spec §6.4: the builder's hand edits to shared files. No page keeps a shared file, so what
// each task's agent was last told of is recorded at refs of the pass, and an edit is told once.

/** The commit holding the shared files as the task's agent was last told of them. */
const toldRef = (pass: PassId, task: TaskId): string => `refs/10db/passes/${pass}/told/${task}`;

/** That record's commit, and what the pass accounted for at each of its files then. */
const toldNoteRef = (pass: PassId, task: TaskId): string =>
  `refs/10db/passes/${pass}/told-notes/${task}`;

const ToldNote = z.object({
  commit: z.string(),
  over: z.record(z.string(), z.string().nullable()),
});

/** A shared file edited by hand, with the commit its lines are counted against. */
export type SharedHandEdit = Pick<FileChange, 'path' | 'added' | 'removed'> & {
  readonly base: string;
};

export interface SharedHandEdits {
  readonly changes: readonly SharedHandEdit[];
  /** Records the files as told, so the next fold names only what changes after. */
  readonly record: () => Promise<void>;
}

/**
 * The pass's shared files that differ from what the task's agent last heard: from the record while the
 * pass still accounts for what it did when the record was made, else from what the pass accounts for
 * now (an unlanded shared change, `accountedAt`, or the pass branch's tip). None while the folder is
 * off the pass's branch, since its files are then another branch's.
 */
export async function readSharedHandEdits(
  deps: Pick<PassWorkDeps, 'state' | 'git'>,
  place: PassTaskPlace,
): Promise<SharedHandEdits> {
  const { git } = deps;
  const db = deps.state.db;
  const { pass, task, repo, branch } = place;
  const matchers = passAreasOf(db, pass.id)
    .filter((area) => area.role === AreaRole.Shared)
    .map((area) => sharedPathOf(db, pass, area.name));
  if (matchers.length === 0 || (await git.currentBranch(repo)) !== branch)
    return { changes: [], record: () => Promise.resolve() };

  const noteRef = toldNoteRef(pass.id, task.id);
  const text = await git.keptNote(repo, noteRef);
  const note = text === null ? null : ToldNote.parse(JSON.parse(text));
  const accounted = accountedAt({ shared: listSharedChanges(db, pass.id) });
  const tip = await git.commitAt(repo, branch);
  // A file put back as the branch or the chain has it is listed by neither git nor the folder.
  const listed = [
    ...new Set([
      ...(await git.changedPaths(repo)),
      ...accounted.keys(),
      ...Object.keys(note?.over ?? {}),
    ]),
  ].filter((path) => matchers.some((shared) => shared(path)));
  // A secret file is never hashed, recorded or named.
  const secret = new Set(await git.secretPaths(repo, listed));
  const candidates = listed.filter((path) => !secret.has(path));

  const atTip = new Map(
    (await git.blobsAt(repo, tip, candidates)).map((file) => [file.path, file.blob]),
  );
  const passBlob = (path: string): string | null => {
    const kept = accounted.get(path);
    return kept ? kept.blob : (atTip.get(path) ?? null);
  };
  const stillTold = (path: string): boolean => note?.over[path] === passBlob(path);
  const bases = Map.groupBy(candidates, (path) =>
    note && stillTold(path) ? note.commit : (accounted.get(path)?.at ?? tip),
  );
  const changes: SharedHandEdit[] = [];
  for (const [base, paths] of bases)
    for (const change of await git.pageChanges(repo, base, paths))
      changes.push({ ...change, base });

  const told = [
    ...new Set([...candidates.filter(stillTold), ...changes.map((change) => change.path)]),
  ];
  const dropped = Object.keys(note?.over ?? {}).some((path) => !told.includes(path));
  return {
    changes,
    record: async () => {
      if (changes.length === 0 && !dropped) return;
      const { sha } = await git.recordPaths({ repo, base: tip, paths: told });
      await git.keepRef(repo, toldRef(pass.id, task.id), sha);
      const over = Object.fromEntries(told.map((path) => [path, passBlob(path)]));
      await git.keepNote(repo, noteRef, JSON.stringify({ commit: sha, over }));
    },
  };
}
