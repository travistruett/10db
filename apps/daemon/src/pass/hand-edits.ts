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

// Workbench spec §6.4: the builder's hand edits. When the builder writes to a page, its files that
// differ from what its last turn left are kept at once as one more kept commit, named on the thread
// and at the head of the message the agent gets, so it keeps them.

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

/** The patches cut to the note's budget, and whether anything was cut. */
function cutPatch(patches: readonly string[]): { readonly text: string; readonly cut: boolean } {
  const out: string[] = [];
  let bytes = 0;
  let cut = false;
  for (const patch of patches) {
    for (const line of patch.trimEnd().split('\n')) {
      if (line === '') continue;
      const shown = line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}…` : line;
      bytes += Buffer.byteLength(shown) + 1;
      if (out.length >= PATCH_LINES || bytes > PATCH_BYTES)
        return { text: out.join('\n'), cut: true };
      out.push(shown);
    }
    // A file's patch read to its cap was cut by the read.
    if (Buffer.byteLength(patch) >= FILE_PATCH_BYTES) cut = true;
  }
  return { text: out.join('\n'), cut };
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
    const { text, cut } = cutPatch(patches);
    const fence = fenceFor(text);
    const diff =
      text === ''
        ? ''
        : `\n\n${fence}diff\n${text}\n${cut || moreFiles ? '…and more\n' : ''}${fence}`;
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
 * commit, and the thread names them. A file whose last write fell in another page's turn while it
 * worked is named apart, erring toward that page: the mtime is all there is. While the page's own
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
  const changed = await git.pageChanges(place.repo, last ?? tip, candidates);
  if (changed.length === 0) return nothing();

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
  for (const file of changed) {
    const mtime = lastWritten(place.repo, file.path);
    const during =
      mtime === undefined ? [] : windows.filter((w) => w.from <= mtime && mtime <= w.to);
    if (during.length === 0) byHand.push({ ...file, firstLine: null });
    else {
      whileWorking.push({ ...file, firstLine: null });
      for (const w of during) lanes.add(w.taskId);
    }
  }
  // The patch is a courtesy: a read that fails leaves the note with the file list alone.
  const patched = byHand.slice(0, PATCH_FILES);
  const patches = await git
    .pageDiff(
      place.repo,
      last ?? tip,
      patched.map((file) => file.path),
      FILE_PATCH_BYTES,
    )
    .catch((): string[] => []);
  const kept = await keepTurnWork(deps, { workstreamId: input.workstreamId, turnId: null });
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
