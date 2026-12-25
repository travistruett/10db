import { EvidenceKind, isFromAgent, type WorkstreamId } from '@10db/contracts';
import { listEvidence, type DbReader } from '@10db/db';
import { withoutRevertNote } from './reverted-work';

/** The builder's notes on a run the judges read: the latest ones, each cut to this many characters. */
export const BUILDER_NOTES_MAX = 3;
export const BUILDER_NOTE_MAX_CHARS = 1_000;

const FROM_PLAN_CHECK = "10db's plan check, not the builder, found this:";

/** The note a plan goes back to its Plan step with when 10db, not the builder, doubted it. */
export function planCheckNote(reason: string): string {
  return `${FROM_PLAN_CHECK} ${reason}. Plan it again, and say in your result which calls are the builder's, or that there are none.`;
}

/** Whether a note kept beside the builder's is 10db's own, as `isFromAgent` says of an agent's. */
const isFromTenDb = (note: string): boolean => note.startsWith(FROM_PLAN_CHECK);

/**
 * What the builder wrote on a run when they retried it or sent it back, oldest first: the latest
 * `BUILDER_NOTES_MAX`, each cut to `BUILDER_NOTE_MAX_CHARS`, without the revert notes 10db writes beside them, an
 * agent's notes or 10db's own. Every judge of the run's calls reads them as the builder's own words, and they can
 * allow a call that crosses a limit.
 */
export function builderNotesOf(db: DbReader, workstreamId: WorkstreamId): string[] {
  return listEvidence(db, workstreamId)
    .filter((e) => e.kind === EvidenceKind.Builder)
    .map((e) => withoutRevertNote(e.summary))
    .filter((note) => note !== '' && !isFromAgent(note) && !isFromTenDb(note))
    .map((note) => note.slice(0, BUILDER_NOTE_MAX_CHARS))
    .slice(-BUILDER_NOTES_MAX);
}
