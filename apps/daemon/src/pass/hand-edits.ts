import { lstatSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { TaskId, WorkstreamId } from '@10db/contracts';
import {
  getTask,
  getWorkstreamRow,
  insertSystemNotice,
  listPassTurns,
  openPassTurn,
} from '@10db/db';
import type { Git } from '../git';
import {
  keepTurnWork,
  keptWorkFacts,
  pageMatcher,
  passKeptRef,
  passTaskPlace,
  readKeptRef,
  type FileChange,
  type KeptWork,
  type PassWorkDeps,
} from './kept-work';
import { readSharedHandEdits } from './shared-hand-edits';

// Workbench spec §6.4: the builder's hand edits. When the builder writes to a page, its files that
// differ from what its last turn left are kept at once as one more kept commit, and they and the
// shared files edited by hand are named on the thread and at the head of the message the agent gets,
// so it keeps them.

/** What a fold of the builder's edits found and kept. */
export interface HandEditFold {
  readonly kept: KeptWork;
  /** Files the builder changed since the page's last turn. */
  readonly byHand: readonly FileChange[];
  /**
   * Files changed outside the page's turns while another page's agent was working, so maybe through
   * its shell, which the guard's hook does not see: not called the builder's. Null with none.
   */
  readonly whileWorking: {
    readonly lanes: readonly string[];
    readonly files: readonly FileChange[];
  } | null;
  /** What the agent's next message starts with; null when nothing was folded. */
  readonly agentNote: string | null;
}

/** A mark of uncertainty: a write this close to another turn is taken to be that turn's. */
const WINDOW_SLACK_MS = 1_000;

const lines = (files: readonly FileChange[]): string =>
  files.map((f) => `- ${f.path} +${String(f.added)} −${String(f.removed)}`).join('\n');

/** The most patch lines the agent's note carries. */
const PATCH_LINES = 200;
/** The most patch bytes the note carries, and what one file's patch may take of them. */
const PATCH_BYTES = 16_384;
const FILE_PATCH_BYTES = 4_096;
/** The longest patch line kept whole; a data URI or minified file's line is cut. */
const LINE_CHARS = 400;
/** The most files whose patch is read. */
const PATCH_FILES = 20;

/** What follows a patch that was cut, and the patches when a file has none. */
const MORE = '…and more';

/**
 * The patches cut to the note's budget of lines and bytes, shared out so that every file shows its
 * start: the shortest is served first, and what it leaves of its share goes to those after it.
 */
function cutPatches(patches: readonly string[], moreFiles: boolean): string {
  const files = patches.map((patch) => ({
    lines: patch
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}…` : line)),
    // A file's patch read to its cap was cut by the read.
    cutByRead: Buffer.byteLength(patch) >= FILE_PATCH_BYTES,
    shown: new Array<string>(),
  }));
  let linesLeft = PATCH_LINES;
  let bytesLeft = PATCH_BYTES;
  const shortestFirst = [...files].sort((a, b) => a.lines.length - b.lines.length);
  for (const [served, file] of shortestFirst.entries()) {
    const lineShare = Math.floor(linesLeft / (files.length - served));
    const byteShare = Math.floor(bytesLeft / (files.length - served));
    let bytes = 0;
    for (const line of file.lines) {
      const size = Buffer.byteLength(line) + 1;
      if (file.shown.length >= lineShare || bytes + size > byteShare) break;
      file.shown.push(line);
      bytes += size;
    }
    linesLeft -= file.shown.length;
    bytesLeft -= bytes;
    if (file.shown.length < file.lines.length || file.cutByRead) file.shown.push(MORE);
  }
  const out = files.flatMap((file) => file.shown);
  if (moreFiles && out.length > 0 && out.at(-1) !== MORE) out.push(MORE);
  return out.join('\n');
}

/** Each file's patch against its own base, in the files' order. */
async function patchesOf(
  git: Git,
  repo: string,
  files: readonly { readonly path: string; readonly base: string }[],
): Promise<string[]> {
  const read = new Map<string, string>();
  for (const [base, group] of Map.groupBy(files, (file) => file.base)) {
    const paths = group.map((file) => file.path);
    const patches = await git.pageDiff(repo, base, paths, FILE_PATCH_BYTES);
    for (const [i, path] of paths.entries()) read.set(path, patches[i] ?? '');
  }
  return files.map((file) => read.get(file.path) ?? '');
}

/** A fence longer than any run of backticks in the patch, so the patch can't close it. */
function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/gu) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(5, longest + 1));
}

const count = (n: number): string => `${String(n)} file${n === 1 ? '' : 's'}`;

/**
 * When a page file was last written: its own time, or for one deleted, the time of the nearest
 * directory still holding its place, which a removal sets. Undefined when neither can be read.
 */
function lastWritten(repo: string, path: string): number | undefined {
  for (let at = path; at !== '.' && at !== ''; at = dirname(at)) {
    const entry = lstatSync(join(repo, at), { throwIfNoEntry: false });
    if (entry) return entry.mtimeMs;
  }
  return lstatSync(repo, { throwIfNoEntry: false })?.mtimeMs;
}

/** The thread's notice for a fold. */
function noticeOf(fold: HandEditFold): string {
  const parts: string[] = [];
  const [only] = fold.byHand;
  if (only && fold.byHand.length === 1)
    parts.push(
      `You edited \`${basename(only.path)}\` by hand (+${String(only.added)} −${String(only.removed)})`,
    );
  else if (fold.byHand.length > 0)
    parts.push(`You edited ${count(fold.byHand.length)} by hand:\n${lines(fold.byHand)}`);
  if (fold.whileWorking)
    parts.push(
      `${count(fold.whileWorking.files.length)} changed outside this page's turns, while ${fold.whileWorking.lanes.join(' and ')} was working:\n${lines(fold.whileWorking.files)}`,
    );
  return parts.join('\n\n');
}

/** What the agent is told of a fold, ahead of the builder's message. */
function agentNoteOf(
  fold: Omit<HandEditFold, 'agentNote'>,
  patches: readonly string[],
  moreFiles: boolean,
): string {
  const parts: string[] = [];
  if (fold.byHand.length > 0) {
    const text = cutPatches(patches, moreFiles);
    const fence = fenceFor(text);
    const diff = text === '' ? '' : `\n\n${fence}diff\n${text}\n${fence}`;
    parts.push(
      `Since your last turn I edited these files by hand; keep my changes:\n${lines(fold.byHand)}${diff}`,
    );
  }
  if (fold.whileWorking)
    parts.push(
      `These files changed outside your turns, while ${fold.whileWorking.lanes.join(' and ')} was working. Keep their changes too:\n${lines(fold.whileWorking.files)}`,
    );
  return parts.join('\n\n');
}

/**
 * Folds the builder's edits into the task's kept work (spec §6.4): the page files that differ from
 * the task's last kept commit (the pass branch's tip before its first) are kept as one more kept
 * commit, and the thread names them with the shared files edited by hand (`readSharedHandEdits`),
 * which stay out of the page's kept work. A file whose last write fell in another page's turn while
 * it worked is named apart, erring toward that page: the mtime is all there is. While the page's own
 * turn is open nothing is folded, since a hand edit then can't be told from the agent's own and is
 * kept with the turn.
 */
export async function foldHandEdits(
  deps: PassWorkDeps,
  input: { readonly workstreamId: WorkstreamId },
): Promise<HandEditFold> {
  const db = deps.state.db;
  const { taskId } = getWorkstreamRow(db, input.workstreamId);
  const nothing = async (): Promise<HandEditFold> => ({
    kept: { ...(await keptWorkFacts(deps, taskId)), made: false, turnFiles: [] },
    byHand: [],
    whileWorking: null,
    agentNote: null,
  });
  if (openPassTurn(db, taskId)) return nothing();
  const place = passTaskPlace(db, taskId);
  const { git } = deps;
  const mine = pageMatcher(db, place.project, place.task, place.pass.id);
  const last = await readKeptRef(git, place.repo, passKeptRef(place.pass.id, taskId));
  const tip = await git.commitAt(place.repo, place.branch);
  // What differs from the tip now, and what the last kept commit changed, which the builder may
  // have put back as the tip has it.
  const listed = [
    ...new Set([
      ...(await git.changedPaths(place.repo)),
      ...(last === null ? [] : await git.filesChangedBetween(place.repo, tip, last)),
    ]),
  ].filter(mine);
  // A secret file is never kept, so it is never hashed or named as a hand edit either: counted, it
  // would differ from the keep at every fold.
  const secret = new Set(await git.secretPaths(place.repo, listed));
  const candidates = listed.filter((path) => !secret.has(path));
  const base = last ?? tip;
  const page = await git.pageChanges(place.repo, base, candidates);
  // No file is both: a shared file is one no page of the pass owns.
  const shared = await readSharedHandEdits(deps, place);
  const changed = [...page.map((file) => ({ ...file, base })), ...shared.changes].sort((a, b) =>
    a.path < b.path ? -1 : 1,
  );
  if (changed.length === 0) {
    await shared.record();
    return nothing();
  }

  const windows = listPassTurns(db, place.pass.id)
    .filter((t) => t.taskId !== taskId)
    .map((t) => ({
      taskId: t.taskId,
      from: new Date(t.startedAt).getTime() - WINDOW_SLACK_MS,
      to: new Date(t.endedAt ?? deps.state.now()).getTime() + WINDOW_SLACK_MS,
    }));
  const byHand: FileChange[] = [];
  const whileWorking: FileChange[] = [];
  const lanes = new Set<TaskId>();
  for (const { path, added, removed } of changed) {
    const file = { path, added, removed, firstLine: null };
    const mtime = lastWritten(place.repo, path);
    const during =
      mtime === undefined ? [] : windows.filter((w) => w.from <= mtime && mtime <= w.to);
    if (during.length === 0) byHand.push(file);
    else {
      whileWorking.push(file);
      for (const w of during) lanes.add(w.taskId);
    }
  }
  // The patch is a courtesy: a read that fails leaves the note with the file list alone.
  const named = new Set(byHand.map((file) => file.path));
  const patched = changed.filter((file) => named.has(file.path)).slice(0, PATCH_FILES);
  const patches = await patchesOf(git, place.repo, patched).catch((): string[] => []);
  const kept = await keepTurnWork(deps, { workstreamId: input.workstreamId, turnId: null });
  await shared.record();
  const found = {
    kept,
    byHand,
    whileWorking:
      whileWorking.length === 0
        ? null
        : { lanes: [...lanes].map((id) => getTask(db, id).title).sort(), files: whileWorking },
  };
  const fold: HandEditFold = {
    ...found,
    agentNote: agentNoteOf(found, patches, byHand.length > patched.length),
  };
  deps.state.write((ctx) => insertSystemNotice(ctx, taskId, noticeOf(fold)));
  return fold;
}
