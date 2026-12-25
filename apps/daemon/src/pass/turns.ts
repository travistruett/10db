import {
  ConflictError,
  NotFoundError,
  SessionActivityData,
  type PassFileChange,
  type PassHoldDto,
  type PassId,
  type PassSharedChangeDto,
  type PassTurnDto,
  type PassTurnFileDiffDto,
  type PassTurnId,
  type PassTurnWithFilesDto,
  type TaskId,
  type TurnActivityDto,
} from '@10db/contracts';
import {
  getBatch,
  getPassTurn,
  getProject,
  getTask,
  listHolds,
  listSharedChanges,
  listTaskTurns,
  getWorkstreamRow,
  listTurnActivity,
  markPassTurnOpened,
  type DbReader,
} from '@10db/db';
import type { StateStore } from '../events';
import { GitError, unquotePath, type Git } from '../git';
import { hunksOfPatch } from '../sessions';
import { pathInFolder } from './open-in-editor';
import { pageMatcher } from './kept-work';
import { sharedKeptIn } from './turn-holds';

// Workbench spec §4.3, §11: a page's turns with the files each changed, a turn's log (Show Log), and
// when the builder first opened a Ready page, which the pass's timing reads.

/** How much of a turn's patch one read takes to find where each file's change starts. */
const FIRST_LINES_BYTES = 256 * 1024;

/**
 * Where each file's change starts, on its new side, from a unified diff: the line of the first added or
 * removed line of its first hunk. Open in Editor takes the builder there.
 */
export function firstChangedLines(diff: string): ReadonlyMap<string, number> {
  const lines = new Map<string, number>();
  let path: string | null = null;
  let at: number | null = null;
  // The lines a hunk still holds on each side: inside it, `+++ x` is an added line and not a header.
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of diff.split('\n')) {
    // No line of a hunk starts so: a hunk cut short must not swallow the next file's header.
    if (line.startsWith('diff --git ')) {
      path = at = null;
      oldLeft = newLeft = 0;
      continue;
    }
    const inHunk = oldLeft > 0 || newLeft > 0;
    if (inHunk && !line.startsWith('\\')) {
      if (!line.startsWith('+')) oldLeft -= 1;
      if (!line.startsWith('-')) newLeft -= 1;
    }
    if (!inHunk && line.startsWith('+++ ')) {
      // Git ends a name that holds a space with a tab, and quotes one with unusual bytes.
      const text = line.slice(4).replace(/\t$/, '');
      const named = text.startsWith('"') ? unquotePath(text) : text;
      path = named.startsWith('b/') ? named.slice(2) : null;
      at = null;
    } else if (!inHunk && line.startsWith('@@ ')) {
      const header = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))?/.exec(line);
      at = header === null ? null : Number(header[2]);
      oldLeft = Number(header?.[1] ?? 1);
      newLeft = Number(header?.[3] ?? 1);
      if (header === null) {
        oldLeft = 0;
        newLeft = 0;
      }
    } else if (path !== null && at !== null && !lines.has(path)) {
      if (line.startsWith('+') || line.startsWith('-')) lines.set(path, Math.max(1, at));
      else if (line.startsWith(' ')) at += 1;
    }
  }
  return lines;
}

/** The files `to` changed against `from`, kept by the pair: commits never change, so neither does it. */
export type TurnFiles = (repo: string, from: string, to: string) => Promise<PassFileChange[]>;

/**
 * Each file `to` changed, marked when it is gone, else with the line its change starts at. A patch cut
 * short is read again for the files it did not reach, until each with a changed line has been read.
 */
async function readTurnFiles(
  git: Git,
  repo: string,
  from: string,
  to: string,
): Promise<PassFileChange[]> {
  const [first, deleted] = await Promise.all([
    git.diffSince(repo, from, to, FIRST_LINES_BYTES),
    git.deletedPaths(repo, from, to),
  ]);
  const gone = new Set(deleted);
  const lines = new Map(firstChangedLines(first.diff));
  // A binary file, an empty one and a change of mode alone have no changed line to find.
  let left = first.files
    .filter((f) => !gone.has(f.path) && (f.added ?? 0) + (f.removed ?? 0) > 0)
    .map((f) => f.path)
    .filter((path) => !lines.has(path));
  let cut = first.truncated;
  while (cut && left.length > 0) {
    const next = await git.diffSince(repo, from, to, FIRST_LINES_BYTES, { only: left });
    for (const [path, line] of firstChangedLines(next.diff)) lines.set(path, line);
    const still = left.filter((path) => !lines.has(path));
    // A read that reached none of them is filled by the first one, which is given up on.
    left = still.length < left.length ? still : still.slice(1);
    cut = next.truncated;
  }
  return first.files.map((f) => ({
    path: f.path,
    added: f.added ?? 0,
    removed: f.removed ?? 0,
    firstLine: lines.get(f.path) ?? null,
    deleted: gone.has(f.path),
  }));
}

/** A `TurnFiles` over `git` that reads each pair of commits once; a pair git can't read changes nothing. */
export function createTurnFiles(git: Git): TurnFiles {
  const read = new Map<string, Promise<PassFileChange[]>>();
  return (repo, from, to) => {
    const key = `${repo}\0${from}\0${to}`;
    const known = read.get(key);
    if (known) return known;
    const files = readTurnFiles(git, repo, from, to).catch((error: unknown) => {
      // A kept commit a later take-out or close let go is gone: it shows no files, and is asked again.
      read.delete(key);
      if (error instanceof GitError) return [];
      throw error;
    });
    read.set(key, files);
    return files;
  };
}

export interface PassTurnsDeps {
  readonly db: DbReader;
  readonly git: Git;
  readonly files: TurnFiles;
}

/** The commit a turn's work is compared with: the run's kept commit before it, else the tip it was kept on. */
export function comparedWith(turns: readonly PassTurnDto[], turn: PassTurnDto): string | null {
  const before = turns
    .filter((t) => t.workstreamId === turn.workstreamId && t.seq < turn.seq && t.keptSha !== null)
    .at(-1);
  return before?.keptSha ?? turn.keptBaseSha;
}

/**
 * The task's turns, oldest first, each with the files its kept commit changed against the kept commit
 * before it in the same run (its pass), or the pass branch tip it was kept on: only the task's page
 * files (`pageMatcher`), since each kept commit is the branch tip of its time with the page laid over
 * it, and another page or a shared change can land on the branch between two turns. After them come the
 * shared files the turn's own holds kept, each against the shared chain as its hold found it (the hold
 * record's parent). A turn that kept nothing new, or whose commit git no longer has, lists none. Reads
 * only.
 */
export async function taskTurns(
  deps: PassTurnsDeps,
  taskId: TaskId,
): Promise<PassTurnWithFilesDto[]> {
  const task = getTask(deps.db, taskId);
  const project = getProject(deps.db, task.projectId);
  const turns = listTaskTurns(deps.db, taskId);
  const matchers = new Map<PassId, (path: string) => boolean>();
  const pageFileOf = (passId: PassId) => {
    const known = matchers.get(passId);
    if (known) return known;
    const mine = pageMatcher(deps.db, project, task, passId);
    matchers.set(passId, mine);
    return mine;
  };
  const holds = new Map<PassId, PassHoldDto[]>();
  const holdsOf = (passId: PassId): PassHoldDto[] => {
    const known = holds.get(passId) ?? listHolds(deps.db, passId);
    holds.set(passId, known);
    return known;
  };
  const changes = new Map<PassId, PassSharedChangeDto[]>();
  const changesOf = (passId: PassId): PassSharedChangeDto[] => {
    const known = changes.get(passId) ?? listSharedChanges(deps.db, passId);
    changes.set(passId, known);
    return known;
  };
  const listed: PassTurnWithFilesDto[] = [];
  for (const turn of turns) {
    const from = comparedWith(turns, turn);
    const passId = passOfRun(deps.db, turn);
    const files =
      turn.keptSha === null || from === null || from === turn.keptSha || passId === null
        ? []
        : (await deps.files(project.repoPath, from, turn.keptSha)).filter((f) =>
            pageFileOf(passId)(f.path),
          );
    const shared: PassFileChange[] = [];
    if (passId !== null)
      for (const { hold, change } of sharedKeptIn(turn, holdsOf(passId), changesOf(passId)))
        for (const f of await deps.files(project.repoPath, `${hold.recordSha}^`, change.sha))
          if (
            change.paths.includes(f.path) &&
            ![...files, ...shared].some((g) => g.path === f.path)
          )
            shared.push(f);
    listed.push({ ...turn, files: [...files, ...shared] });
  }
  return listed;
}

/** The pass a turn's run belongs to: a pass task runs only in its pass's batch. */
function passOfRun(db: DbReader, turn: PassTurnDto): PassId | null {
  const { batchId } = getWorkstreamRow(db, turn.workstreamId);
  return batchId === null ? null : (getBatch(db, batchId).passId ?? null);
}

/** The turn's log, oldest first: what the agent said and each tool it called. */
export function turnLog(db: DbReader, turnId: PassTurnId): TurnActivityDto[] {
  return listTurnActivity(db, getPassTurn(db, turnId)).flatMap((row) => {
    // A row the daemon wrote, read from disk: parsed before it is trusted.
    const parsed = SessionActivityData.safeParse(row.data);
    return parsed.success
      ? [{ at: row.at, kind: parsed.data.kind, summary: parsed.data.summary }]
      : [];
  });
}

/**
 * Notes that the builder opened the task's Ready page for this turn, the first time only; a turn not
 * Ready is left as it is. Refused for a turn of another task.
 */
export function openTurn(state: StateStore, taskId: TaskId, turnId: PassTurnId): void {
  state.write((ctx) => {
    const turn = getPassTurn(ctx.tx, turnId);
    if (turn.taskId !== taskId)
      throw new ConflictError(`Turn ${String(turn.seq)} is another task's`);
    markPassTurnOpened(ctx, turnId);
  });
}

/** How much of one file's turn diff is read for the thread. */
const TURN_DIFF_BYTES = 256 * 1024;

/**
 * What one turn changed in one file, as hunks, from the commits `taskTurns` lists the file from: a page
 * file's from the turn's kept commit against the one it is compared with (`comparedWith`), else a shared
 * file's from the turn's own hold that kept it, only `path`. A path that is not a relative one inside the
 * project is refused (400) before git is asked; a file the turn did not change shows no hunks. Reads only.
 */
export async function turnFileDiff(
  deps: Pick<PassTurnsDeps, 'db' | 'git'>,
  taskId: TaskId,
  turnId: PassTurnId,
  path: string,
): Promise<PassTurnFileDiffDto> {
  const task = getTask(deps.db, taskId);
  const project = getProject(deps.db, task.projectId);
  pathInFolder(project.repoPath, path);
  const turns = listTaskTurns(deps.db, taskId);
  const turn = turns.find((t) => t.id === turnId);
  if (turn === undefined) throw new NotFoundError("This page's turn", turnId);
  const none = { hunks: [], truncated: false };
  const passId = passOfRun(deps.db, turn);
  if (passId === null) return none;
  const from = comparedWith(turns, turn);
  const ranges: { readonly base: string; readonly head: string }[] = [];
  if (
    turn.keptSha !== null &&
    from !== null &&
    from !== turn.keptSha &&
    pageMatcher(deps.db, project, task, passId)(path)
  )
    ranges.push({ base: from, head: turn.keptSha });
  const holds = listHolds(deps.db, passId);
  for (const { hold, change } of sharedKeptIn(turn, holds, listSharedChanges(deps.db, passId)))
    if (change.paths.includes(path)) ranges.push({ base: `${hold.recordSha}^`, head: change.sha });
  // The first that changed the file is the one the turn's list counted.
  for (const { base, head } of ranges) {
    const { diff, truncated } = await deps.git.diffSince(
      project.repoPath,
      base,
      head,
      TURN_DIFF_BYTES,
      { only: [path] },
    );
    if (diff === '') continue;
    const parsed = hunksOfPatch(diff);
    return {
      hunks: [...(parsed?.hunks ?? [])],
      truncated: truncated || (parsed?.truncated ?? false),
    };
  }
  return none;
}
