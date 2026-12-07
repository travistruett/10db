import { TaskMessageKind, type TaskId } from '@10db/contracts';
import {
  findPass,
  getTaskKeptWork,
  insertSystemNotice,
  lastTakeOut,
  listTaskThreadRows,
  markTaskKeptWorkPutBack,
  setTaskKeptWork,
  type TaskKeptWork,
  type WriteContext,
} from '@10db/db';
import { holdsSavedFiles, wentBackRef, type PutBackHolding } from '../delivery';
import type { Git, PutBackFilesResult } from '../git';
import { holdsOwner, owningClaim } from '../guard';
import { keepPutBackWork, keptRef, readKeptRef, type PassWorkDeps } from './kept-work';

// Workbench spec §5.4: a taken-out task's kept work goes back into the folder when a later pass takes
// it, all of it or none (`decisions/2026-12-07-saved-work-goes-back-whole-or-not-at-all.md`), so
// nothing the builder did to a file since is written over and no folder is left half applied.

const ownerWords = (path: string, project: PutBackHolding['project']): string => {
  const owner = owningClaim(path, project);
  if (owner.kind === 'hazards') return `held by ${owner.names.join(', ')}`;
  return owner.kind === 'area' ? `held by area ${owner.name}` : 'owned by no claim';
};

const count = (n: number): string => `${String(n)} file${n === 1 ? '' : 's'}`;

const listed = (paths: readonly string[]): string => paths.map((p) => `- ${p}`).join('\n');

/** Writes `body` on the task's thread unless a notice already says exactly that, so a refusal repeated at every start is said once. */
function noticeOnce(ctx: WriteContext, taskId: TaskId, body: string): void {
  const said = listTaskThreadRows(ctx.tx, taskId).some(
    (m) => m.kind === TaskMessageKind.Notice && m.body === body,
  );
  if (!said) insertSystemNotice(ctx, taskId, body);
}

/**
 * Sets the task's saved-work ref to `sha`, the commit its record names. A lane's park records its
 * lane's tip without the ref; work the ref holds that `sha` does not contain is kept at a ref of its
 * own first, so none is dropped.
 */
export async function pinKeptRef(
  git: Git,
  repo: string,
  taskId: TaskId,
  sha: string,
): Promise<void> {
  const ref = keptRef(taskId);
  const held = await readKeptRef(git, repo, ref);
  if (held === sha) return;
  if (held !== null && !(await git.isAncestor(repo, held, sha)))
    await git.keepRef(repo, `${ref}-${held.slice(0, 8)}`, held);
  await git.keepRef(repo, ref, sha);
}

/**
 * Before a put-back of `kept`, holds the whole saved work at the task's went-back ref when only part
 * of it goes back (`partial`). A commit already there that has all of `kept` stays, so files that went
 * back earlier are still judged; one that lacks some of it is kept at a ref of its own first.
 */
async function pinWentBackRef(
  git: Git,
  repo: string,
  taskId: TaskId,
  kept: TaskKeptWork,
  partial: boolean,
): Promise<void> {
  const ref = wentBackRef(taskId);
  const held = await readKeptRef(git, repo, ref);
  if (held === null) {
    if (partial) await git.keepRef(repo, ref, kept.keptSha);
    return;
  }
  if (await holdsSavedFiles(git, repo, held, kept)) return;
  await git.keepRef(repo, `${ref}-${held.slice(0, 8)}`, held);
  await git.keepRef(repo, ref, kept.keptSha);
}

/**
 * Puts the task's kept work back into the folder at `repo`, all of it or none. A file still exactly
 * as the task's last take-out left it (the former pass's branch version where that pass had landed on
 * it, else the file as it was before that pass) takes the kept version; any other is merged three
 * ways from the commit the work was kept on; a file that already holds the work is left as it is. When
 * any file does not merge, no file is written, the work stays saved at its ref as it was, and the
 * thread says so once. A file the take-out itself left, because it kept changing, is not touched.
 * With `holding`, only the files its claims own go back; the others stay saved, narrowed to a commit
 * on the kept one before any file is written, and the thread names each with the claim that owns it.
 * Once the files are written the task records as saved only those others, or nothing, so a later
 * start never puts the same work back twice; what went back is then kept as the task's work in its
 * pass. The ref stays until the work lands. A rerun after a restart takes a file already holding the
 * kept version as put back.
 */
export async function putBackKeptWork(
  deps: PassWorkDeps,
  input: { readonly repo: string; readonly taskId: TaskId; readonly holding?: PutBackHolding },
): Promise<{ readonly applied: readonly string[]; readonly left: readonly string[] }> {
  const db = deps.state.db;
  const { git } = deps;
  const { repo, taskId } = input;
  const kept = getTaskKeptWork(db, taskId);
  if (kept === null) return { applied: [], left: [] };
  const last = lastTakeOut(db, taskId);
  const former = last === undefined ? undefined : findPass(db, last.passId);
  const leftThen = new Set(last?.left ?? []);
  const touched = new Set(
    former === undefined
      ? []
      : await git.filesChangedBetween(repo, former.startSha, kept.keptBaseSha),
  );
  const before = former === undefined ? kept.keptBaseSha : former.startSha;
  const keptFiles = (await git.filesChangedBetween(repo, kept.keptBaseSha, kept.keptSha)).filter(
    (path) => !leftThen.has(path),
  );
  const { holding } = input;
  const files =
    holding === undefined
      ? keptFiles
      : keptFiles.filter((path) => holdsOwner(path, holding.project, holding.claims));
  const unheld = keptFiles.filter((path) => !files.includes(path));
  const stillSaved =
    unheld.length === 0 || holding === undefined
      ? ''
      : `\nStill saved, because this run does not hold the claim that owns them:\n${unheld.map((p) => `- ${p} (${ownerWords(p, holding.project)})`).join('\n')}`;
  const ref = keptRef(taskId);
  // A lane's park records its work without the ref; the refusal below names it, and narrowing needs it.
  await pinKeptRef(git, repo, taskId, kept.keptSha);
  if (files.length === 0 && unheld.length > 0) {
    deps.state.write((ctx) => {
      noticeOnce(ctx, taskId, `Its saved work stays saved at ${ref}.${stillSaved}`);
    });
    return { applied: [], left: [] };
  }
  const plan = await Promise.all(
    files.map(async (path) => ({
      path,
      asLeft: await git.blobAt(repo, touched.has(path) ? kept.keptBaseSha : before, path),
    })),
  );
  await pinWentBackRef(git, repo, taskId, kept, unheld.length > 0);
  // What stays saved is narrowed first, so nothing can fail between the files' write and the record's.
  const narrowed =
    unheld.length === 0
      ? null
      : await git.narrowKeptRef(repo, ref, { sha: kept.keptSha, base: kept.keptBaseSha }, unheld);
  let put: PutBackFilesResult;
  try {
    put =
      plan.length === 0
        ? { kind: 'applied', written: [], present: [] }
        : await git.putBackFiles({
            repo,
            base: kept.keptBaseSha,
            theirs: kept.keptSha,
            files: plan,
          });
  } catch (error) {
    if (narrowed !== null) await git.keepRef(repo, ref, kept.keptSha);
    throw error;
  }
  if (put.kind === 'refused') {
    if (narrowed !== null) await git.keepRef(repo, ref, kept.keptSha);
    const { conflicts } = put;
    deps.state.write((ctx) => {
      noticeOnce(
        ctx,
        taskId,
        `Its saved work (${kept.keptSha.slice(0, 8)}) was not put back: it no longer applies cleanly here, so no file was written and it stays saved at ${ref}.\nThe saved work does not merge with:\n${listed(conflicts)}`,
      );
    });
    return { applied: [], left: conflicts };
  }
  const done = new Set([...put.written, ...put.present]);
  const applied = files.filter((path) => done.has(path));
  await git.refreshIndex(repo, put.written);
  deps.state.write((ctx) => {
    if (narrowed === null) markTaskKeptWorkPutBack(ctx, taskId);
    else
      setTaskKeptWork(ctx, taskId, {
        keptSha: narrowed,
        keptBaseSha: kept.keptBaseSha,
        claims: kept.claims,
      });
    insertSystemNotice(
      ctx,
      taskId,
      `Put back its saved UI Workbench work: ${count(applied.length)}.${stillSaved}`,
    );
  });
  await keepPutBackWork(deps, taskId, applied);
  return { applied, left: [] };
}
