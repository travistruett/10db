import {
  CopyId,
  CopyName,
  CopyStep,
  PassCopyState,
  copyNameFor,
  type ProjectId,
} from '@10db/contracts';
import { and, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import * as schema from '../schema';
import { getProject } from './projects';
import type { DbReader, WriteContext } from './store';

/**
 * A separate copy's readable name, stored on its journal row, its pass or its pull-request copy row. It stays the copy's own for
 * as long as the copy does, however its title or project is renamed.
 */

const liveJournal = ne(schema.localCopies.step, CopyStep.Retired);
const livePassCopy = ne(schema.passes.copyState, PassCopyState.Gone);
const livePullRequestCopy = isNull(schema.pullRequestCopies.retiredAt);

/** The names the live copies of every project hold: no two may start what they start under one name. */
function liveCopyNames(db: DbReader): Set<string> {
  const rows = [
    ...db
      .select({ name: schema.localCopies.copyName })
      .from(schema.localCopies)
      .where(liveJournal)
      .all(),
    ...db.select({ name: schema.passes.copyName }).from(schema.passes).where(livePassCopy).all(),
    ...db
      .select({ name: schema.pullRequestCopies.copyName })
      .from(schema.pullRequestCopies)
      .where(livePullRequestCopy)
      .all(),
  ];
  return new Set(rows.flatMap((row) => (row.name === null ? [] : [row.name])));
}

/** Whether a live copy holds this name. */
export function copyNameHeld(db: DbReader, name: CopyName): boolean {
  return liveCopyNames(db).has(name);
}

/** A name for a copy about to be written, which no live copy holds. */
export function takeCopyName(
  w: WriteContext,
  copy: { readonly projectId: ProjectId; readonly title: string; readonly copyId: CopyId },
): CopyName {
  return copyNameFor(
    { projectName: getProject(w.tx, copy.projectId).name, title: copy.title, copyId: copy.copyId },
    liveCopyNames(w.tx),
  );
}

/** The name of the copy with this id, retired or not; null when no copy has it. */
export function getCopyName(db: DbReader, copyId: CopyId): CopyName | null {
  const row =
    db
      .select({ name: schema.localCopies.copyName })
      .from(schema.localCopies)
      .where(eq(schema.localCopies.copyId, copyId))
      .get() ??
    db
      .select({ name: schema.passes.copyName })
      .from(schema.passes)
      .where(eq(schema.passes.copyId, copyId))
      .get() ??
    db
      .select({ name: schema.pullRequestCopies.copyName })
      .from(schema.pullRequestCopies)
      .where(eq(schema.pullRequestCopies.copyId, copyId))
      .get();
  return row === undefined || row.name === null ? null : CopyName.parse(row.name);
}

/**
 * Names every live copy that has none, one made before copies had names. A row whose copy id does
 * not read as one is left as it is. It emits nothing: no client is sent the name.
 */
export function nameUnnamedCopies(w: WriteContext): void {
  const journals = w.tx
    .select({
      batchId: schema.localCopies.batchId,
      copyId: schema.localCopies.copyId,
      title: schema.batches.title,
      projectId: schema.batches.projectId,
    })
    .from(schema.localCopies)
    .innerJoin(schema.batches, eq(schema.batches.id, schema.localCopies.batchId))
    .where(and(liveJournal, isNull(schema.localCopies.copyName)))
    .all();
  for (const row of journals) {
    const copyId = CopyId.safeParse(row.copyId);
    if (!copyId.success) continue;
    w.tx
      .update(schema.localCopies)
      .set({ copyName: takeCopyName(w, { ...row, copyId: copyId.data }) })
      .where(eq(schema.localCopies.batchId, row.batchId))
      .run();
  }
  const passes = w.tx
    .select({
      passId: schema.passes.id,
      copyId: schema.passes.copyId,
      title: schema.passes.name,
      projectId: schema.passes.projectId,
    })
    .from(schema.passes)
    .where(and(livePassCopy, isNotNull(schema.passes.copyId), isNull(schema.passes.copyName)))
    .all();
  for (const row of passes) {
    const copyId = CopyId.safeParse(row.copyId);
    if (!copyId.success) continue;
    w.tx
      .update(schema.passes)
      .set({ copyName: takeCopyName(w, { ...row, copyId: copyId.data }) })
      .where(eq(schema.passes.id, row.passId))
      .run();
  }
}
