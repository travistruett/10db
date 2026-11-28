import { isAbsolute, normalize, relative } from 'node:path';
import {
  SessionActivityData,
  WorkstreamState,
  type BatchDto,
  type ProjectDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { getTask, listToolActivity, listWorkstreams, type DbReader } from '@10db/db';
import { keptRoot, saveKept } from './kept-files';
import { lanesInProjectCheckout, checkoutOf } from './checkout';
import { post, type DeliveryContext } from './context';
import { listPaths } from './cards';
import { CardTier } from '../inbox';

// The files in the builder's folder that stop a landing: who wrote them, and the answer that saves them
// and puts the folder back as its branch has it.

/**
 * The agents' own names for the tools that write a file. A session's activity row names the tool and
 * what it aimed at, so an edit by one of these names the file it wrote.
 */
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'apply_patch'] as const;

/** The states of a run that is over without its work landing. */
const OVER_STATES: readonly WorkstreamState[] = [WorkstreamState.Cancelled, WorkstreamState.Failed];

/** A run of the folder that is over, and which of the listed files its edits wrote. */
export interface RunEdits {
  readonly workstreamId: WorkstreamId;
  readonly taskId: TaskId;
  readonly taskTitle: string;
  readonly state: typeof WorkstreamState.Cancelled | typeof WorkstreamState.Failed;
  readonly paths: readonly string[];
}

/** The listed files split by who wrote them: runs that are over, and the rest, whoever made them. */
export interface FolderEdits {
  readonly runs: readonly RunEdits[];
  /** Files no run's edits name; they may be the builder's own. */
  readonly others: readonly string[];
}

/** `target` as a path inside `folder`, or null for one outside it. */
function insideFolder(folder: string, target: string): string | null {
  const path = isAbsolute(target) ? relative(folder, target) : normalize(target);
  if (path === '' || path === '..' || path.startsWith('../') || isAbsolute(path)) return null;
  return path;
}

/**
 * Which of `paths` a cancelled or failed run of the project's folder wrote, read from the edits its
 * sessions logged. A file only a shell command wrote, or whose session rows were pruned, is among the
 * `others`: nothing here says it is the builder's.
 */
export function attributeFolderEdits(
  db: DbReader,
  project: ProjectDto,
  paths: readonly string[],
): FolderEdits {
  const wanted = new Set(paths);
  const runs: RunEdits[] = [];
  for (const ws of listWorkstreams(db, { projectId: project.id, states: OVER_STATES })) {
    if (checkoutOf(db, ws) !== project.repoPath) continue;
    if (ws.state !== WorkstreamState.Cancelled && ws.state !== WorkstreamState.Failed) continue;
    const written = new Set<string>();
    for (const data of listToolActivity(db, ws.id, EDIT_TOOLS)) {
      // A row the daemon wrote, read from disk: parsed before it is trusted.
      const parsed = SessionActivityData.safeParse(data);
      const target = parsed.success ? parsed.data.tool?.target : null;
      const path =
        target === null || target === undefined ? null : insideFolder(project.repoPath, target);
      if (path !== null && wanted.has(path)) written.add(path);
    }
    if (written.size === 0) continue;
    runs.push({
      workstreamId: ws.id,
      taskId: ws.taskId,
      taskTitle: getTask(db, ws.taskId).title,
      state: ws.state,
      paths: [...written].sort(),
    });
  }
  const named = new Set(runs.flatMap((r) => r.paths));
  return { runs, others: paths.filter((p) => !named.has(p)) };
}

/** What `saveAndClearFolderEdits` did. */
export type FolderCleared =
  /** Nothing was saved or removed, and `why` says so. */
  | { readonly kind: 'refused'; readonly why: string }
  /** `saved` are under `dir` (null when there were none); `cleared` are back as the branch has them. */
  | {
      readonly kind: 'cleared';
      readonly dir: string | null;
      readonly saved: readonly string[];
      readonly cleared: readonly string[];
      /** Listed files that still block: a folder entry, an ignored file, or one whose rewrite was refused. */
      readonly left: readonly string[];
      /** Listed files that already hold what HEAD holds: clean, or changed only in the index. */
      readonly matching: readonly string[];
    };

/**
 * Saves the listed files that are still changed in the project's folder under the kept folder, checks
 * every copy by size and SHA-256, and only then puts each of them back as HEAD has it: a changed file is
 * rewritten and a new one removed. A file not on `paths` is never read or written. A file changed since
 * it was copied, a folder entry, a file git ignores and anything the rewrite refuses are left as they are
 * and named in `left`; a listed file already holding what HEAD holds (clean, or changed only in the
 * index, which is never written) is named in `matching`. Nothing is removed while a run works in the
 * folder, or when a copy is not good.
 */
export async function saveAndClearFolderEdits(
  ctx: Pick<DeliveryContext, 'state' | 'git' | 'clock' | 'keptRoot'>,
  project: ProjectDto,
  batch: Pick<BatchDto, 'id'>,
  paths: readonly string[],
): Promise<FolderCleared> {
  if (lanesInProjectCheckout(ctx.state.db, project) > 0)
    return {
      kind: 'refused',
      why: 'a run is working in your folder, and its edits may be among them',
    };
  const folder = project.repoPath;
  const files = paths.filter((p) => !p.endsWith('/'));
  const dirs = paths.filter((p) => p.endsWith('/'));
  const changed = new Set(await ctx.git.changedPaths(folder, files));
  const stillChanged = files.filter((p) => changed.has(p));
  const onDisk = await ctx.git.hashOnDisk(folder, stillChanged);
  const expect = onDisk.map((e) => ({ path: e.path, blob: e.blob }));
  const present = onDisk.filter((e) => e.blob !== null).map((e) => e.path);
  let dir: string | null = null;
  if (present.length > 0) {
    try {
      dir = (
        await saveKept({
          root: ctx.keptRoot ?? keptRoot(),
          name: `landing-${batch.id}`,
          worktree: folder,
          files: present,
          at: ctx.clock.now(),
        })
      ).dir;
    } catch (error) {
      return {
        kind: 'refused',
        why: `a copy was not good, so nothing was removed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  const head = await ctx.git.head(folder);
  const restored = await ctx.git.restoreFiles(
    folder,
    stillChanged.map((path) => ({ path, from: head })),
    expect,
  );
  const cleared = new Set(restored.written);
  // A listed file that is not changed in the worktree is ignored by git (an ignored file in the way, which
  // is never touched), or holds what HEAD holds: clean, or changed only in the index, which is not written.
  const unlisted = files.filter((p) => !changed.has(p));
  const ignored: string[] = [];
  const matching: string[] = [];
  const there = new Map((await ctx.git.hashOnDisk(folder, unlisted)).map((e) => [e.path, e.blob]));
  for (const path of unlisted)
    ((there.get(path) ?? null) === (await ctx.git.blobAt(folder, head, path))
      ? matching
      : ignored
    ).push(path);
  return {
    kind: 'cleared',
    dir,
    saved: present,
    cleared: stillChanged.filter((p) => cleared.has(p)),
    left: [...dirs, ...restored.left, ...ignored],
    matching,
  };
}

/** The one notice that says what Save and Clear did, or why it did nothing. */
export function postFolderCleared(
  ctx: Pick<DeliveryContext, 'inbox'>,
  project: ProjectDto,
  batch: Pick<BatchDto, 'id' | 'title'>,
  result: FolderCleared,
): void {
  const key = `folder-cleared:${batch.id}`;
  if (result.kind === 'refused') {
    post(ctx.inbox, project.id, {
      tier: CardTier.Notice,
      taskId: null,
      key,
      tone: 'warning',
      line: `Your folder's files were left as they are for "${batch.title}"`,
      body: `10db saved and removed nothing: ${result.why}. Answer Save and Clear again once that is settled.`,
    });
    return;
  }
  const where =
    result.dir === null
      ? 'There was nothing left to copy.'
      : `10db copied ${String(result.saved.length)} to ${result.dir} and checked each copy by size and hash before it put anything back.`;
  const left =
    result.left.length === 0
      ? ''
      : `\n\n10db left these as they are, and the landing still waits on them (a folder, a file git ignores, or a file that changed after it was copied); settle them yourself:\n${listPaths(result.left)}`;
  const matching =
    result.matching.length === 0
      ? ''
      : `\n\nThese already match your branch in the folder, so there was nothing to clear. If the landing still waits on them, the change is staged in git's index, which 10db never writes; unstage it with git restore --staged:\n${listPaths(result.matching)}`;
  const goesOn =
    result.left.length === 0 && result.matching.length === 0
      ? 'The landing goes on by itself.'
      : 'The landing goes on by itself only once nothing is left above.';
  const cleared =
    result.cleared.length === 0
      ? 'Nothing was put back.'
      : `Put back as your branch has them:\n${listPaths(result.cleared)}`;
  post(ctx.inbox, project.id, {
    tier: CardTier.Notice,
    taskId: null,
    key,
    tone: result.left.length === 0 && result.matching.length === 0 ? 'info' : 'warning',
    line: `Cleared ${String(result.cleared.length)} ${result.cleared.length === 1 ? 'file' : 'files'} from your folder for "${batch.title}"`,
    body: `${where}\n\n${cleared}${left}${matching}\n\n${goesOn}`,
  });
}
