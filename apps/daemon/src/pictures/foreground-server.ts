import { basename } from 'node:path';
import type { Listener } from '../folders';
import type { ProcessRow } from '../sandbox';

// A dev server run in the foreground (`vite --port $PORT`) never returns, so its command's exit can't say the app is
// up. An address that answers can't either: a command may leave its server in the background and go on to migrate or
// seed. What tells them apart is what else the command still runs: every process above the server has to be one known to
// do nothing but wait for it, as a script that starts a server may seed next. A shell looks the same while it waits for
// a server it left in the background with a builtin (`vite & read -t 5; seed`), so that one is taken for up too early.

/** Programs that only run what they are told and wait for it, by name. */
const WAITING_PROGRAMS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'make', 'pnpm']);

/** `node` running one of these as its script: the first word after it, so a script that is handed one doesn't count. */
const nodeRuns = (script: string): RegExp =>
  new RegExp(String.raw`^(?:\S*/)?node \S*/${script}(?: |$)`);

/** pnpm where it is a script rather than a program of its own. */
const PNPM_SCRIPT = nodeRuns(String.raw`pnpm(?:\.[cm]?js)?`);

/**
 * The rest of what only waits, by its command line as `ps` prints it, where the program's name says too little. A
 * framework is here when its dev command starts the server as a child and does nothing else itself.
 */
const WAITING_LINES: readonly RegExp[] = [
  PNPM_SCRIPT,
  // npm names its process after its command; npx is `npm exec`.
  /^npm /,
  nodeRuns(String.raw`yarn(?:-\d[\w.-]*)?(?:\.[cm]?js)?`),
  // Bun waits for a binary or a package script, but runs a file in this very process, and `bun run dev` may be either
  // (`dev.ts`). So only the servers that `preview/serve-command.ts` has it run, by name.
  /^(?:\S*\/)?bun run (?:--cwd \S+ )?(?:astro|next|nuxi|nuxt|react-router|react-scripts|remix|vite|webpack|webpack-dev-server)(?: |$)/,
  nodeRuns(String.raw`node_modules/(?:\.bin/next|next/dist/bin/next) dev`),
  nodeRuns(String.raw`node_modules/(?:\.bin/react-router|@react-router/dev/bin\.cjs) dev`),
  nodeRuns(
    String.raw`node_modules/(?:\.bin/react-scripts|react-scripts/bin/react-scripts\.js) start`,
  ),
];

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

const programOf = ({ comm }: ProcessRow): string => basename(comm ?? '');

/** The processes of the trees that start at `tops`, those included: the ones whose command lines `servesAlone` reads. */
export function processesFrom(
  rows: readonly ProcessRow[],
  tops: readonly number[],
): ReadonlySet<number> {
  const children = Map.groupBy(rows, (row) => row.ppid);
  const tree = new Set(tops);
  // A set's own additions are visited too, so this walks the whole tree.
  for (const pid of tree) for (const child of children.get(pid) ?? []) tree.add(child.pid);
  return tree;
}

/**
 * Whether the server on `port` is the one thing the command still runs: from the command's shell down to it, each
 * process is one that only waits and has one child beside pnpm's helper, and nothing but the server and what it started
 * listens there. Its own children don't matter (a dev server's bundler). A command with other work under way or yet to
 * come, and a port Docker or another program serves, are a no.
 */
export function servesAlone({
  rows,
  commandLines,
  listeners,
  port,
  shells,
}: {
  readonly rows: readonly ProcessRow[];
  /** The command lines of `processesFrom(rows, shells)`; where one is missing, only the program's name can tell. */
  readonly commandLines: ReadonlyMap<number, string>;
  readonly listeners: readonly Listener[];
  readonly port: number;
  /** Where the command begins: its shell or, as a sandbox's host may have helpers of its own, each child of that host. */
  readonly shells: readonly number[];
}): boolean {
  const serving = new Set(listeners.filter((one) => one.port === port).map((one) => one.pid));
  if (serving.size === 0) return false;
  const lineOf = (pid: number): string => commandLines.get(pid) ?? '';
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const children = Map.groupBy(rows, (row) => row.ppid);
  /** The one process `row` waits for, if waiting for it is all `row` does. */
  const waitsFor = (row: ProcessRow): ProcessRow | null => {
    const line = lineOf(row.pid);
    if (!WAITING_PROGRAMS.has(programOf(row)) && !WAITING_LINES.some((known) => known.test(line)))
      return null;
    const isPnpm = programOf(row) === 'pnpm' || PNPM_SCRIPT.test(line);
    const [only, ...others] = (children.get(row.pid) ?? []).filter(
      ({ pid }) => !(isPnpm && PNPM_HELPERS.has(lineOf(pid))),
    );
    return only === undefined || others.length > 0 ? null : only;
  };
  return shells.some((shell) => {
    let at = byPid.get(shell) ?? null;
    while (at !== null && !serving.has(at.pid)) at = waitsFor(at);
    if (at === null) return false;
    const tree = processesFrom(rows, [at.pid]);
    return [...serving].every((pid) => tree.has(pid));
  });
}
