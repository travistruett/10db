import type { Listener } from '../folders';
import { isEqualOrUnder, type ProcessRow } from '../sandbox';

// A start command can leave its server in a session of its own (Node's `detached`, `setsid`). When the command's part
// in it lasts milliseconds, launchd has the server, in a group of its own, before any sample of the ledger sees it, so
// neither the tree nor the group says whose it is. This says when it is provably the copy's all the same. It is asked
// only for a copy the runtime cut: in a standing copy lanes and the builder run servers too, so nothing here would
// prove anything.

const LAUNCHD = 1;

/**
 * The listeners on the app's port that only the copy's start command can have left. Each works in the copy's folder;
 * it and every process above it, up to launchd, started no earlier than the command (`since`, in ms), so a terminal, an
 * editor or an older process manager above it is a no; and nothing in its process group is older, since a stop
 * signals the group. Start times are whole seconds, so one from the command's own second counts as no earlier: only
 * the copy's own setup runs in its folder then. What the reading does not show is a no.
 */
export function leftServers({
  rows,
  since,
  listeners,
  port,
  folder,
}: {
  readonly rows: readonly ProcessRow[];
  readonly since: number;
  readonly listeners: readonly Listener[];
  readonly port: number;
  /** The copy's folder with its links resolved, as a listener's is. */
  readonly folder: string;
}): ReadonlySet<number> {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  // A start time that can't be read compares false.
  const isNew = (row: ProcessRow): boolean => Date.parse(row.startedAt) >= since;
  const handedToLaunchd = (row: ProcessRow): boolean => {
    const seen = new Set<number>();
    for (let at: ProcessRow | undefined = row; at !== undefined; at = byPid.get(at.ppid)) {
      if (!isNew(at) || seen.has(at.pid)) return false;
      if (at.ppid === LAUNCHD) return true;
      seen.add(at.pid);
    }
    return false;
  };
  const found = listeners.flatMap(({ pid, port: at, cwd }) => {
    const row = byPid.get(pid);
    return at === port &&
      cwd !== null &&
      isEqualOrUnder(cwd, folder) &&
      row !== undefined &&
      handedToLaunchd(row) &&
      rows.every((mate) => mate.pgid !== row.pgid || isNew(mate))
      ? [pid]
      : [];
  });
  return new Set(found);
}
