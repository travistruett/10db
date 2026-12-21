import { BuilderOwns, CARD_OPENS, Urgency } from '@10db/contracts';
import { findOpenByFoldKey, listProjects, type DbReader, type WriteContext } from '@10db/db';
import type { OffsiteAlert } from '../backups';
import type { StateStore } from '../events';
import { resolveCard, type InboxService } from './service';
import { CardTier, decidedByBuilder } from './card-tier';

const FOLD_KEY = 'offsite-backup-failing';
const RESOLVED = 'The off-Mac backup copy worked again, or was turned off';
const LEFT_BEHIND = 'The backup folder was left behind when this database was moved';

const openCards = (db: DbReader) =>
  listProjects(db).flatMap((p) => {
    const card = findOpenByFoldKey(db, p.id, FOLD_KEY);
    return card === undefined ? [] : [card];
  });

/** Closes the failing-copy card in a database that no longer names a backup folder, inside its write. */
export function resolveMovedOffsiteBackupCard(ctx: WriteContext): void {
  for (const card of openCards(ctx.tx)) resolveCard(ctx, card.id, LEFT_BEHIND);
}

/**
 * Tells the builder the nightly off-Mac backup copy keeps failing, so they needn't open Settings to find out.
 * One card, raised once the copy has failed twice in a row, that links to Settings › Backups and closes itself
 * on the next copy that works (or when the copy is turned off or pointed at another folder). A further failure
 * while the card is open changes nothing.
 */
export function createOffsiteBackupCard(deps: {
  readonly state: StateStore;
  readonly inbox: InboxService;
}): OffsiteAlert {
  return {
    raise(failures, message) {
      if (openCards(deps.state.db).length > 0) return;
      // The card is the builder's, not a project's: the first project carries it.
      const projectId = listProjects(deps.state.db)[0]?.id;
      if (projectId === undefined) return;
      deps.inbox.flag({
        projectId,
        workstreamId: null,
        tier: CardTier.Ask,
        urgency: Urgency.Normal,
        closesWhen: {
          by: 'withdrawn',
          when: 'the next off-Mac backup copy works (backups/offsite)',
        },
        decision: decidedByBuilder(BuilderOwns.YourHands),
        brief: {
          happened: `The last ${String(failures)} nightly copies of your backup to Google Drive failed.`,
          yours:
            'Only you can fix it: sign in to Google Drive on this Mac and free some room, or pick another folder in Settings › Backups.',
          did: ['Tried the copy each night and kept the backup on this Mac.'],
          ifLeft: 'Your backup and notes stay on this Mac only, with no copy off it.',
        },
        title: 'The backup copy to Google Drive keeps failing',
        body: [
          `The off-Mac copy failed ${String(failures)} nights in a row. The latest error: ${message === '' ? 'none was given' : message}`,
          'The nightly backup on this Mac is still made. Check that Google Drive is running and signed in with space left, or pick another folder in Settings › Backups.',
          'This card closes itself once a copy works.',
        ].join('\n'),
        detail: { [CARD_OPENS]: { to: 'settings', section: 'backups', label: 'Open Backups' } },
        foldKey: FOLD_KEY,
      });
    },
    clear() {
      for (const card of openCards(deps.state.db)) deps.inbox.resolve(card.id, RESOLVED);
    },
  };
}
