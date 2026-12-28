import { PageStatus } from './page-status';

// Workbench spec §4.6, design review D16: the Workbench changes on its own, so it says out loud only what
// the builder acts on: a page becoming ready, a question, a failure and a broken preview. Nothing else
// is announced.

/** A page as the announcer compares it with how it was. */
export interface AnnouncedPage {
  readonly taskId: string;
  readonly label: string;
  readonly status: PageStatus;
  /** The page's state line; for a page that asks, whether it is a question or a permission. */
  readonly line: string;
}

const SAID: Partial<Record<PageStatus, (page: AnnouncedPage) => string>> = {
  [PageStatus.Ready]: (page) => `${page.label} is ready`,
  [PageStatus.Asks]: (page) =>
    `${page.label} ${page.line.charAt(0).toLowerCase()}${page.line.slice(1)}`,
  [PageStatus.Failed]: (page) => `${page.label} failed`,
  [PageStatus.PreviewBroken]: (page) => `${page.label} broke the preview`,
};

/** What to say for the pages `now` that came into a ready, asking, failed or preview-broken state since `before`. */
export function announcements(
  before: readonly AnnouncedPage[],
  now: readonly AnnouncedPage[],
): string[] {
  const was = new Map(before.map((page) => [page.taskId, page]));
  return now.flatMap((page) => {
    const say = SAID[page.status];
    const past = was.get(page.taskId);
    // A page that stays asking asks something new when its line changes: a question to a permission.
    const same =
      past?.status === page.status && (page.status !== PageStatus.Asks || past.line === page.line);
    return say === undefined || same ? [] : [say(page)];
  });
}
