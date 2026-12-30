import { basename } from 'node:path';
import type { Listener } from '../folders';
import type { ProcessRow } from '../sandbox';

// A dev server run in the foreground (`vite --port $PORT`) never returns, so its command's exit can't say the app is
// up. An address that answers can't either: a command may leave its server in the background and go on to migrate or
// seed. What tells them apart is what else the command still runs.

/**
 * The helper pnpm keeps beside whatever it runs, as `ps` prints its command line (a line's end is `\012`): a shell that
 * only reads pnpm's pipe, and kills the process groups pnpm started if pnpm dies without ending them. It does none of
 * the command's work, so it is no sign that the command has more to do. Matched whole: any other wording may be a
 * script of the project's.
 */
const PNPM_HELPER_LINES = [
  "sh -c trap '' INT TERM HUP",
  'unset TMOUT',
  "groups=' '",
  'while read -r line; do',
  '  group=${line#?}',
  '  case $line in',
  '    +*) groups="$groups$group " ;;',
  '    -*)',
  '      case $groups in',
  '        *" $group "*) groups="${groups%% "$group" *} ${groups#* "$group" }" ;;',
  '      esac',
  '      ;;',
  '  esac',
  'done',
  'for group in $groups; do kill -9 -"$group"; done',
];
const LINE_END = String.raw`\012`;
/** Its wordings: not every pnpm says the `TMOUT` line. */
const PNPM_HELPERS: ReadonlySet<string> = new Set([
  PNPM_HELPER_LINES.join(LINE_END),
  PNPM_HELPER_LINES.filter((line) => line !== 'unset TMOUT').join(LINE_END),
]);

/** The processes a pnpm started: `servesAlone` finds pnpm's helper among them by their command lines. */
export function startedByPnpm(rows: readonly ProcessRow[]): readonly number[] {
  const pnpms = new Set(
    rows
      .filter(({ comm }) => comm !== undefined && basename(comm) === 'pnpm')
      .map(({ pid }) => pid),
  );
  return rows.filter(({ ppid }) => pnpms.has(ppid)).map(({ pid }) => pid);
}

/**
 * Whether the server on `port` is the one thing the command still runs: from the command's shell down to it, each
 * process has one child beside pnpm's helper, and nothing but it and what it started listens there. Its own children
 * don't matter (a dev server's bundler). A command with other work under way, and a port Docker or another program
 * serves, are a no.
 */
export function servesAlone({
  rows,
  commandLines,
  listeners,
  port,
  shells,
}: {
  readonly rows: readonly ProcessRow[];
  /** The command lines of what `startedByPnpm` names; one that is missing is taken for work under way. */
  readonly commandLines: ReadonlyMap<number, string>;
  readonly listeners: readonly Listener[];
  readonly port: number;
  /** Where the command begins: its shell or, as a sandbox's host may have helpers of its own, each child of that host. */
  readonly shells: readonly number[];
}): boolean {
  const serving = new Set(listeners.filter((one) => one.port === port).map((one) => one.pid));
  if (serving.size === 0) return false;
  const helpers = new Set(
    startedByPnpm(rows).filter((pid) => PNPM_HELPERS.has(commandLines.get(pid) ?? '')),
  );
  const children = Map.groupBy(
    rows.filter((row) => !helpers.has(row.pid)),
    (row) => row.ppid,
  );
  /** The first process that serves the port on the single chain down from `shell`. */
  const serverBelow = (shell: number): number | null => {
    for (let at = shell; ;) {
      if (serving.has(at)) return at;
      const [only, ...others] = children.get(at) ?? [];
      if (only === undefined || others.length > 0) return null;
      at = only.pid;
    }
  };
  const treeOf = (top: number): ReadonlySet<number> => {
    const tree = new Set([top]);
    // A set's own additions are visited too, so this walks the whole tree.
    for (const pid of tree) for (const child of children.get(pid) ?? []) tree.add(child.pid);
    return tree;
  };
  return shells.some((shell) => {
    const server = serverBelow(shell);
    if (server === null) return false;
    const tree = treeOf(server);
    return [...serving].every((pid) => tree.has(pid));
  });
}
