import { existsSync } from 'node:fs';
import { ReviewGenerationState, ReviewLinkState } from '@10db/contracts';
import { getReviewLink, listReviewGenerations, type DbReader } from '@10db/db';
import type { CopyJournal } from '../delivery';

// A share's copy holds what its reviewers did in the app, so it outlives the daemon that made it: the next one
// runs the app in the same copy. Every other made copy is removed at start-up.

/** Whether the link still shows this generation; a share starting over is not live until its new copy is. */
function isLive(db: DbReader, share: NonNullable<CopyJournal['share']>): boolean {
  const link = getReviewLink(db, share.linkId);
  if (
    link === null ||
    link.state === ReviewLinkState.Ended ||
    link.state === ReviewLinkState.Failed
  )
    return false;
  return listReviewGenerations(db, share.linkId).some(
    (one) => one.number === share.generation && one.state === ReviewGenerationState.Live,
  );
}

/** Whether a left copy is a share's to run again: its app came up in it, its folder stands and its link is live. */
export function isKeptShare(db: DbReader, journal: CopyJournal): boolean {
  const { share } = journal;
  return share?.ready === true && existsSync(journal.path) && isLive(db, share);
}
