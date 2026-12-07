import type { CallRuns, RunText } from './call-runs';
import { INTERPRETERS, MAKES } from './leading-command';

// What 10db read of a kind's newest call, for the advice on its card: everything read, uncut, and whether that is
// all the call runs. The card shows a bounded excerpt; the advice reads this, so nothing cut from the excerpt, no
// variable and no package script line escapes it. A reading that left something unread is never called clean.

export interface PrecedentReading {
  /** Every recipe with its variables, every script whole, and the runner's `package.json` line; null when none. */
  readonly text: string | null;
  /** False when a bound cut the walk or a command in what was read runs something 10db did not read. */
  readonly complete: boolean;
}

/** Nothing read, and nothing known to be missing: the advice goes by the command's name. */
export const UNREAD: PrecedentReading = { text: null, complete: true };

const PACKAGE_RUNNERS: ReadonlySet<string> = new Set(['pnpm', 'npm', 'yarn', 'bun']);
/** A package runner's own commands: anything else it is given runs a `package.json` script. */
const RUNNER_COMMANDS: ReadonlySet<string> = new Set([
  'install',
  'i',
  'ci',
  'add',
  'remove',
  'rm',
  'uninstall',
  'update',
  'up',
  'upgrade',
  'outdated',
  'list',
  'ls',
  'why',
  'audit',
  'link',
  'unlink',
  'pack',
  'store',
  'config',
  'help',
  'version',
  'init',
]);
/** A package runner's options that take the next word as their value. */
const RUNNER_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-C',
  '--dir',
  '--prefix',
  '--filter',
  '-F',
  '--workspace',
  '-w',
  '--cwd',
]);
/** Words that start a command without being its program. */
const PREFIXES: ReadonlySet<string> = new Set([
  'if',
  'then',
  'else',
  'elif',
  'do',
  'while',
  'until',
  '!',
  'time',
  'exec',
  'command',
  'env',
  'nohup',
  '{',
  '(',
]);
/** Folders whose programs are the system's, read by their name alone. */
const SYSTEM_BIN = /^\/(?:usr\/(?:local\/)?)?s?bin\/|^\/opt\/homebrew\/bin\//;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const MAKE_VARIABLE_ASSIGNMENT =
  /^(?:(?:export|override)\s+)*([A-Za-z_][A-Za-z0-9_.-]*)\s*(?::::=|::=|:=|\?=|\+=|=)\s*(.*)$/;
const MAKE_CALL = /\$[({]MAKE[)}]/g;

function textOf(run: RunText): string {
  if (run.kind === 'script') return `${run.path}\n${run.text}`;
  const needs = run.prerequisites.length === 0 ? '' : ` (needs ${run.prerequisites.join(' ')})`;
  return [`${run.makefile}: ${run.target}${needs}`, ...run.variables, run.recipe].join('\n');
}

/** Each variable's value as a make recipe uses it, the last assignment winning. */
function makeValues(runs: readonly RunText[]): Map<string, string> {
  const values = new Map<string, string>();
  for (const run of runs) {
    if (run.kind !== 'make') continue;
    for (const line of run.variables) {
      const found = MAKE_VARIABLE_ASSIGNMENT.exec(line);
      if (found?.[1] !== undefined) values.set(found[1], found[2] ?? '');
    }
  }
  return values;
}

/** A recipe line with the make variable that starts a command replaced by its value, a few levels deep. */
function expanded(command: string, values: Map<string, string>): string {
  let line = command;
  for (let depth = 0; depth < 3; depth++) {
    const lead = /^\$[({]([A-Za-z_][A-Za-z0-9_.-]*)[)}]/.exec(line);
    const value = lead?.[1] === undefined ? undefined : values.get(lead[1]);
    if (lead === null || value === undefined) return line;
    line = `${value}${line.slice(lead[0].length)}`;
  }
  return line;
}

/** The commands a text holds, roughly as a shell splits them: by line, `&&`, `||`, `;`, `|` and backticks. */
function commandsOf(text: string): string[] {
  return text
    .replace(/\\\n/g, ' ')
    .replace(MAKE_CALL, 'make')
    .replace(/\$\(shell\s/g, '\n')
    .split(/&&|\|\||[;|\n`]/)
    .map((part) => part.trim().replace(/^[@+-]+/, ''))
    .filter((part) => part !== '' && !part.startsWith('#'));
}

const unquoted = (word: string): string => word.replace(/^["'(]+|["')]+$/g, '');

/**
 * Whether a command runs something 10db did not read: a make target, a script by path or after an interpreter, a
 * module or sourced file, or a package runner's script. Programs that run no project file of their own are read by
 * name and pattern in the advice, so they are not missing.
 */
function runsUnread(
  command: string,
  readTargets: ReadonlySet<string>,
  wasRead: (path: string) => boolean,
): boolean {
  const words = command.split(/\s+/).map(unquoted);
  let at = 0;
  while (at < words.length && (PREFIXES.has(words[at] ?? '') || ASSIGNMENT.test(words[at] ?? '')))
    at += 1;
  let program = words[at] ?? '';
  const args = words.slice(at + 1).filter((word) => word !== '');
  if (program === '' || program === 'cd') return false;
  if (program.startsWith('$')) return true;
  if (SYSTEM_BIN.test(program)) program = program.split('/').at(-1) ?? program;
  else if (program.includes('/')) return !wasRead(program);
  if (MAKES.has(program)) {
    const targets: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const word = args[i] ?? '';
      if (word === '-f' || word === '--file' || word.startsWith('--file=')) return true;
      if (word === '-C' || word === '--directory' || word === '-j') i += 1;
      else if (!word.startsWith('-') && !word.includes('=')) targets.push(word);
    }
    return targets.length === 0 || targets.some((target) => !readTargets.has(target));
  }
  if (program === 'source' || program === '.') return !wasRead(args[0] ?? '');
  if (INTERPRETERS.has(program)) {
    const [first] = args;
    if (first === undefined || first === '-c' || first === '-e') return false;
    return first.startsWith('-') || !wasRead(first);
  }
  if (program === 'npx') return false;
  if (PACKAGE_RUNNERS.has(program)) {
    let i = 0;
    while (i < args.length && (args[i] ?? '').startsWith('-'))
      i += RUNNER_VALUE_OPTIONS.has(args[i] ?? '') ? 2 : 1;
    const sub = args[i];
    if (sub === undefined || sub === 'exec' || sub === 'x') return false;
    return !RUNNER_COMMANDS.has(sub);
  }
  return false;
}

/**
 * The reading of what one call runs: `found` from `callRuns`, the runner's `package.json` line for a runner's key,
 * and the call itself, whose own make targets and scripts must be among what was read. `checkout` turns an
 * absolute path in it into the repository's.
 */
export function precedentReading(
  call: string,
  found: CallRuns,
  packageScript: string | null,
  checkout: string,
): PrecedentReading {
  const parts = found.runs.map(textOf);
  if (packageScript !== null) parts.push(`package.json script ${packageScript}`);
  const text = parts.join('\n\n').trim();
  const readTargets = new Set(
    found.runs.flatMap((run) => (run.kind === 'make' ? [run.target] : [])),
  );
  const readPaths = found.runs.flatMap((run) => (run.kind === 'script' ? [run.path] : []));
  const wasRead = (path: string): boolean => {
    const inRepo = path.startsWith(`${checkout}/`) ? path.slice(checkout.length + 1) : path;
    const tail = inRepo.replace(/^(?:\.\.?\/)+/, '');
    return tail !== '' && readPaths.some((read) => read === tail || read.endsWith(`/${tail}`));
  };
  const values = makeValues(found.runs);
  // A runner's call runs its `package.json` line, which is read below in its place.
  const commands = [
    ...(packageScript === null ? [call] : []),
    ...found.runs.map((run) => (run.kind === 'make' ? run.recipe : run.text)),
    ...(packageScript === null ? [] : [packageScript.slice(packageScript.indexOf(':') + 1)]),
  ]
    .flatMap(commandsOf)
    .map((command) => expanded(command, values));
  const unread = commands.some((command) => runsUnread(command, readTargets, wasRead));
  return {
    text: text === '' ? null : text,
    complete: !found.cut && !unread,
  };
}
