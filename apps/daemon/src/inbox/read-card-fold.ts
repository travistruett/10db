import type { InboxItemId, ProjectId } from '@10db/contracts';
import { listOpenByFoldKeyPrefix, type DbReader } from '@10db/db';
import { isEqualOrUnder } from '../sandbox';

// A Read card, from a Claude lane's Read tool or a Codex session's `request_read`, is folded by the path it
// asks about. A path under a folder that already has an open card joins that card, and allowing the folder
// closes the cards beneath it, so one folder is asked about once, not once for the folder and once per file.

const PREFIX = 'read:';
/** Outside `PREFIX`, so no folder's card folds a secret's Read in or closes its card. */
const SECRET_PREFIX = 'read-secret:';

/** The fold key of the Read card for `real`: one per path, whichever provider's session asks. */
export function readCardFoldKey(real: string): string {
  return `${PREFIX}${real}`;
}

/**
 * The fold key of a read tool's card for `real`, the checkout's secret or a folder that holds it. It folds only
 * with asks for that same path: the secret is opened by an answer on its own card, never by one on a folder above it.
 */
export function secretReadCardFoldKey(real: string): string {
  return `${SECRET_PREFIX}${real}`;
}

/** The fold-key prefixes of every Read card, for closing one whose runs are finished. */
export const READ_CARD_PREFIXES = [PREFIX, SECRET_PREFIX] as const;

/** The path a Read card's fold key names. */
const pathOf = (foldKey: string): string => foldKey.slice(PREFIX.length);

/**
 * The fold key a request for `paths` raises its card under: that of the open card for the widest folder that
 * holds every path, else the path's own when there is one. Several paths with no card for all
 * of them fold with nothing (null), since a card for one of them would not cover the rest once allowed.
 */
export function readCardFoldKeyFor(
  db: DbReader,
  projectId: ProjectId,
  paths: readonly string[],
): string | null {
  const [first] = paths;
  if (first === undefined) return null;
  const [widest] = listOpenByFoldKeyPrefix(db, PREFIX)
    .filter(
      (card) =>
        card.projectId === projectId &&
        paths.every((path) => isEqualOrUnder(path, pathOf(card.foldKey))),
    )
    .sort((a, b) => a.foldKey.length - b.foldKey.length);
  if (widest !== undefined) return widest.foldKey;
  return paths.length === 1 ? readCardFoldKey(first) : null;
}

/**
 * The open Read card of a project whose folder holds, or is held by, one of `paths` (absolute): the card whose
 * answer decides whether work that names that path can read it. Null when no open card concerns them.
 */
export function openReadCardNaming(
  db: DbReader,
  projectId: ProjectId,
  paths: readonly string[],
): InboxItemId | null {
  const card = listOpenByFoldKeyPrefix(db, PREFIX).find((open) => {
    if (open.projectId !== projectId) return false;
    const folder = pathOf(open.foldKey);
    return paths.some((path) => isEqualOrUnder(path, folder) || isEqualOrUnder(folder, path));
  });
  return card?.id ?? null;
}

/** The open Read cards of a project strictly beneath `folder`, which allowing `folder` covers. */
export function readCardsBeneath(
  db: DbReader,
  projectId: ProjectId,
  folder: string,
): { readonly id: InboxItemId }[] {
  return listOpenByFoldKeyPrefix(db, PREFIX)
    .filter(
      (card) =>
        card.projectId === projectId &&
        pathOf(card.foldKey) !== folder &&
        isEqualOrUnder(pathOf(card.foldKey), folder),
    )
    .map(({ id }) => ({ id }));
}
