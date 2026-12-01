import type { WorkstreamId } from '@10db/contracts';
import { getBatch, getWorkstreamRow, type DbReader } from '@10db/db';
import { NOTICE_KEY } from './notices';

/** The verbs of work whose aim is to bring a branch and its base together. */
const RECONCILING =
  /\b(reconcil\w*|integrat\w*|merg\w*|rebas\w*|resolv\w*|catch(?:ing)?[ -]up|sync\w*)/i;

/** Words that name the base a branch is brought together with. */
const mentionsBase = (text: string, base: string): boolean =>
  text.includes(`origin/${base}`) || /\b(the )?(conflicting )?base( branch)?\b/i.test(text);

/**
 * Whether a task or follow-up reads as work to bring a copy and its base together. Such a task runs
 * in the project's checkout or a copy of its own, never in the copy it names, so it can't do it.
 */
export function reconcilesBase(text: string, base: string): boolean {
  return RECONCILING.test(text) && mentionsBase(text, base);
}

/**
 * What a lane is told when it files work to reconcile its copy with the base while the batch's
 * base-conflict notice stands, or null when the filing is fine. The conflict is settled in the lane's
 * own copy: a refused claim sends the run to its merge step, and a conflict git can't lay out as
 * markers is the builder's, shown on the batch's task cards.
 */
export function baseConflictFilingRefusal(
  db: DbReader,
  workstreamId: WorkstreamId,
  text: string,
): string | null {
  const row = getWorkstreamRow(db, workstreamId);
  if (row.batchId === null) return null;
  const batch = getBatch(db, row.batchId);
  if (batch.worktreePath === null) return null;
  if (!batch.notices.some((n) => n.key === NOTICE_KEY.baseConflict)) return null;
  if (!reconcilesBase(text, batch.baseBranch)) return null;
  return `This branch conflicts with origin/${batch.baseBranch}, and a task filed to reconcile it would run in another checkout, which can't reach this copy: it is not filed. 10db sends a run that needs a claim the conflict holds back to its merge step in this copy, after you end your turn with your work committed. A conflict git can't lay out as markers is shown on the batch's task cards; carry on with your other work, and if it is all that is left, ask the builder with ask_human.`;
}
