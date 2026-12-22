import {
  ReviewGenerationState,
  ReviewLinkState,
  reviewAppOrigin,
  reviewShellOrigin,
  type ReviewLabel,
  type ReviewLinkId,
} from '@10db/contracts';
import {
  foldReviewLinkQuota,
  listReviewGenerations,
  listUnendedReviewLinks,
  restartReviewLinkQuota,
  setReviewLinkState,
  type ReviewLinkRow,
} from '@10db/db';
import type { StateStore } from '../events';
import { DoorTable, type DoorLink } from '../review-door';
import type { SharedApps } from '../review-preview';
import { postBrokenNotice } from './broken-notice';
import { createRouterSettings } from './router-settings';

// The tunnel's source (spec "3.6 Link states"): the door's table entry of every link that serves. The Mac
// believes its own rows for the link, and `SharedApps.serving` for where its app is: a link whose app this daemon
// has not started and proved has no entry, whatever an earlier run wrote. A link past its expiry is never listed.

/** A link's answer bytes a day. */
const LINK_QUOTA_BYTES = 2_000_000_000;

/** Whether the link has a generation to serve: Ready, or Creating once its generation is Live. */
export function linkServes(link: ReviewLinkRow): boolean {
  return (
    link.state === ReviewLinkState.Ready ||
    (link.state === ReviewLinkState.Creating && link.liveGeneration !== null)
  );
}

/** The start of `now`'s day, UTC, in epoch ms. */
export function dayStart(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

function entryOf(
  link: ReviewLinkRow,
  router: string,
  state: StateStore,
  serving: SharedApps['serving'],
): DoorLink | null {
  const generation = listReviewGenerations(state.db, link.id).find(
    (row) => row.number === link.liveGeneration && row.state === ReviewGenerationState.Live,
  );
  const app = generation === undefined ? null : serving(link.id, generation.number);
  if (generation === undefined || app === null) return null;
  return {
    label: link.label,
    epoch: link.epoch,
    expiresAt: link.expiresAt,
    quotaBytesLeft: Math.max(0, LINK_QUOTA_BYTES - link.bytesUsed),
    quotaFrom: link.quotaFrom,
    shellOrigin: reviewShellOrigin(router, link.hostname),
    appOrigin: reviewAppOrigin(router, link.hostname),
    adapter: {
      framing: link.adapter.framing,
      serviceWorker: link.adapter.serviceWorker,
      picker: link.adapter.picker,
    },
    browserHosts: link.commands.browserHosts,
    generations: [
      {
        number: generation.number,
        state: 'live',
        address: app.address,
        port: app.port,
        host: app.host,
        route: link.route,
        cookies: [...app.cookies],
        folder: app.folder,
      },
    ],
  };
}

/**
 * One entry for each link that serves and hasn't expired. One write first begins a new count for a link the door
 * counts from zero: every link with `doorStarted`, and one that `last`, the labels of the table before, does not
 * hold. It carries what the door counted into `bytes_used`; on a link whose count began before today (UTC) it
 * clears it. An entry the door's schema refuses is left out and its
 * link made Broken and named to `broke`, so one bad entry never blocks the table.
 */
export function doorLinks(
  state: StateStore,
  serving: SharedApps['serving'],
  now: Date,
  doorStarted: boolean,
  last: ReadonlySet<ReviewLabel>,
  broke: (id: ReviewLinkId) => void,
): readonly DoorLink[] {
  const settings = createRouterSettings(state).read();
  if (settings === null) return [];
  const at = now.getTime();
  const today = dayStart(now);
  const listed = (): ReviewLinkRow[] =>
    listUnendedReviewLinks(state.db).filter(
      (link) => linkServes(link) && Date.parse(link.expiresAt) > at,
    );
  const comesBack = (link: ReviewLinkRow): boolean =>
    !last.has(link.label) &&
    link.liveGeneration !== null &&
    serving(link.id, link.liveGeneration) !== null;
  const stale = listed().filter(
    (link) => doorStarted || Date.parse(link.quotaFrom) < today || comesBack(link),
  );
  if (stale.length > 0) {
    const quotaFrom = now.toISOString();
    state.write((ctx) => {
      for (const link of stale) {
        if (Date.parse(link.quotaFrom) < today) restartReviewLinkQuota(ctx, link.id, quotaFrom);
        else foldReviewLinkQuota(ctx, link.id, quotaFrom);
      }
    });
  }
  const entries: DoorLink[] = [];
  for (const link of listed()) {
    const entry = entryOf(link, settings.address, state, serving);
    if (entry === null) continue;
    const parsed = DoorTable.safeParse({ v: 1, version: 0, links: [entry] });
    if (parsed.success) {
      entries.push(entry);
      continue;
    }
    const issue = parsed.error.issues[0];
    const where =
      issue === undefined ? '' : ` (${issue.path.slice(2).join('.')}: ${issue.message})`;
    const wrote = state.write((ctx) => {
      const failure = `The link's entry in the door's table was refused${where}.`;
      const changed = setReviewLinkState(ctx, link.id, { state: ReviewLinkState.Broken, failure });
      if (changed) postBrokenNotice(ctx, link.id, failure);
      return changed;
    });
    if (wrote) broke(link.id);
  }
  return entries;
}
