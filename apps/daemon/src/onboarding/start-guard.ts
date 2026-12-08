import { posix } from 'node:path';
import { isDirectiveLine, parseRules } from '../trust';
import { projectNamesIn } from './compose-facts';
import { makeRecipe, makeTargetOf, withoutMakeComments } from './make-facts';

// Whether a start command gives a copy its own compose project. A compose stack a copy starts under the
// builder's own project name takes the builder's running stack over, so this fails closed: a start is copy-aware
// only when what Notice read of it branches on a copy's variable, and anything Notice did not read counts as fixed.

export interface StartGuardInput {
  /** The root Makefile with its includes appended. */
  readonly makefile: string;
  /** The root package's scripts. */
  readonly scripts: Readonly<Record<string, string>>;
  /** Every tracked path. */
  readonly files: ReadonlySet<string>;
  /** The script files Notice read, by path. */
  readonly scriptTexts: ReadonlyMap<string, string>;
  readonly command: string;
}

export interface StartGuard {
  /** The read recipe branches on a TENDB_ variable (directly or through one it sets), or names its project from a variable. */
  readonly copyAware: boolean;
  /** The start runs something Notice did not read: a sub-make, an unread or second-level script. */
  readonly unread: boolean;
  /** What was read mentions compose. */
  readonly mentionsCompose: boolean;
  /**
   * Project names the start pins: a literal `-p` or `--project-name` (also through a variable that holds one), and
   * `COMPOSE_PROJECT_NAME` set to a literal in the Makefile, on a recipe line or in a script. A pinned name fixes the
   * stack whatever else the recipe branches on.
   */
  readonly names: readonly string[];
}

const TENDB = /TENDB_\w+/;
const SCRIPT_EXTENSION = /\.(?:sh|bash|py|js|mjs|cjs|ts|rb|pl|php)$/;
const SHELL_TEST = /\bif\b|\[|\btest\b|&&|\|\||:[-+?=]/;
const INTERPRETER_ARGUMENT =
  /(?:\b(?:bash|sh|zsh|source|exec|python3?|node|ruby)\s+|(?<![\w.])\.\/)([\w./-]+)/g;
const PROJECT_FLAG = /(?:^|\s)(?:-p|--project-name)(?:\s+|=)(\S+)/;
/** A runner Notice does not read the tasks of: whatever it runs is unseen. */
const OTHER_RUNNER =
  /^(?:(?:npm|pnpm|yarn|bun|npx|bunx)\s|(?:just|task|tilt|foreman|overmind|honcho|nx|turbo)\b)/;
const SUB_MAKE = /^(?:(?:exec|sudo)\s+)?(?:make\b|\$[({]MAKE[)}])/;
const MAKE_FLAGS = /\bmake\b[^\n]*\s(?:-C|-f|--directory|--file)\b/;
/** The words of a line that are code: a trailing comment is cut. */
const code = (line: string): string => line.replace(/(?<![$\\])\s#.*$/, '');
const variablesIn = (text: string): string[] =>
  [...text.matchAll(/\$[({]?(\w+)/g)].flatMap((m) => m[1] ?? []);
const word = (name: string): RegExp => new RegExp(`\\b${name}\\b`);

/** The Makefile variables set from a TENDB_ variable, or inside a conditional that tests one. */
function derivedVariables(makefile: string): Set<string> {
  const derived = new Set<string>();
  const tests = (line: string): boolean =>
    TENDB.test(line) || [...derived].some((name) => word(name).test(line));
  for (let pass = 0; pass < 5; pass += 1) {
    const before = derived.size;
    const frames: boolean[] = [];
    for (const line of makefile.split('\n')) {
      if (line.startsWith('\t')) continue;
      if (isDirectiveLine(line)) {
        const text = code(line).trim();
        if (text.startsWith('endif')) frames.pop();
        else if (text.startsWith('else')) {
          if (/^else\s+if/.test(text)) frames[frames.length - 1] = tests(text);
        } else frames.push(tests(text));
        continue;
      }
      const set = /^\s*(?:(?:export|override)\s+)*([A-Za-z_]\w*)\s*[:?+!]*=\s*(.*)$/.exec(line);
      if (set !== null && (frames.some(Boolean) || tests(code(set[2] ?? ''))))
        derived.add(set[1] ?? '');
    }
    if (derived.size === before) break;
  }
  return derived;
}

/** The recipe a start command runs, from the Makefile or a package script; null when it is neither readable. */
function recipeOf(input: StartGuardInput, makefile: string): { recipe: string; unread: boolean } {
  const rules = parseRules(makefile);
  const fromTarget = (target: string): { recipe: string; unread: boolean } => ({
    recipe: makeRecipe(makefile, target),
    unread: !rules.has(target),
  });
  const target = makeTargetOf(input.command);
  if (target !== null) return fromTarget(target);
  const script = /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/.exec(input.command.trim())?.[1];
  if (script === undefined) return { recipe: input.command, unread: false };
  const body = input.scripts[script];
  if (body === undefined) return { recipe: '', unread: true };
  const inner = makeTargetOf(body.trim());
  return inner === null ? { recipe: body, unread: false } : fromTarget(inner);
}

/** The repository paths a piece of shell text runs, or tries to: a script, a `./` path, or a tracked path. */
function runPaths(
  recipe: string,
  files: ReadonlySet<string>,
): { path: string; tracked: boolean }[] {
  const found = new Map<string, boolean>();
  for (const line of recipe.split('\n')) {
    const text = line.replace(/^\s*[@+-]+/, '');
    for (const token of text.split(/[\s;&|()'"`=]+/)) {
      if (token === '' || /^[-$/]/.test(token) || token.includes('://')) continue;
      const path = posix.normalize(token);
      const tracked = files.has(path);
      if (
        token.startsWith('./') ||
        token.startsWith('../') ||
        SCRIPT_EXTENSION.test(token) ||
        (tracked && token.includes('/'))
      )
        found.set(path, tracked);
    }
  }
  return [...found].map(([path, tracked]) => ({ path, tracked }));
}

/** Whether a script's text runs another tracked file: a second level Notice does not read. */
function runsAnother(path: string, text: string, files: ReadonlySet<string>): boolean {
  for (const m of text.matchAll(INTERPRETER_ARGUMENT)) {
    const ref = m[1] ?? '';
    if (ref.startsWith('-')) continue;
    const near = posix.join(posix.dirname(path), ref);
    if ((files.has(ref) && ref !== path) || (files.has(near) && near !== path)) return true;
  }
  return false;
}

/** The Makefile's variables as written at the top level, last assignment winning (`?=` only fills a gap). */
function definitions(makefile: string): Map<string, string> {
  const defs = new Map<string, string>();
  for (const line of makefile.split('\n')) {
    if (line.startsWith('\t') || isDirectiveLine(line)) continue;
    const set = /^\s*(?:(?:export|override)\s+)*([A-Za-z_]\w*)\s*(:{0,2}=|\?=|\+=)\s*(.*)$/.exec(
      line,
    );
    if (set === null) continue;
    const [, name = '', op = '', raw = ''] = set;
    const value = code(raw).trim();
    if (op === '?=' && defs.has(name)) continue;
    defs.set(name, op === '+=' && defs.has(name) ? `${defs.get(name) ?? ''} ${value}` : value);
  }
  return defs;
}

export function startGuard(input: StartGuardInput): StartGuard {
  const makefile = withoutMakeComments(input.makefile);
  const { recipe, unread: missing } = recipeOf(input, makefile);
  let unread = missing;
  const defs = definitions(makefile);
  // One level of make variables, so `$(DC) up` with `DC := docker compose -p shop` is read as what it runs.
  const expand = (line: string): string =>
    line.replace(/\$[({](\w+)[)}]/g, (whole, name: string) => defs.get(name) ?? whole);
  const lines = recipe.split('\n').map((line) => ({ raw: line, expanded: expand(line) }));
  const expanded = lines.map((l) => l.expanded).join('\n');
  const derived = [...derivedVariables(makefile)];
  const mentions = (line: string): boolean =>
    TENDB.test(line) || derived.some((name) => word(name).test(line));
  const copyVariable = (name: string): boolean =>
    name.startsWith('TENDB_') || derived.includes(name);

  const names: string[] = [];
  let namedFromVariable = false;
  let branches = false;
  const pin = (value: string): void => {
    const bare = value.replace(/^['"]|['"]$/g, '');
    if (!bare.includes('$')) names.push(bare);
    else if (variablesIn(bare).some(copyVariable)) namedFromVariable = true;
    // A name from a variable that is not a copy's, and not the Makefile's to resolve, is a stack Notice can't name.
    else unread = true;
  };

  for (const { raw, expanded: line } of lines) {
    const text = line.replace(/^\s*[@+-]+/, '').trim();
    // A command word that is a variable nothing here sets, or a make function that builds a command, runs unseen.
    if (/^\$[({]\w+[)}]/.test(text) || /^\$[({]call\b/.test(text)) unread = true;
    if (SUB_MAKE.test(text) || OTHER_RUNNER.test(text)) unread = true;
    if (mentions(code(raw)) && (isDirectiveLine(raw) || SHELL_TEST.test(code(raw))))
      branches = true;
    // A copy variable in the raw flag keeps the name a copy's even when a Makefile variable holds a literal too.
    const rawFlag = PROJECT_FLAG.exec(raw)?.[1];
    if (rawFlag !== undefined && rawFlag.includes('$') && variablesIn(rawFlag).some(copyVariable))
      namedFromVariable = true;
    // Only the flags of the compose command itself: `mkdir -p` and `next dev -p` beside it are not its name.
    const at = line.search(/\bcompose\b/);
    if (at >= 0) {
      const flag = PROJECT_FLAG.exec(line.slice(at).split(/&&|;|\|/, 1)[0] ?? '')?.[1];
      if (
        flag !== undefined &&
        !(rawFlag?.includes('$') === true && variablesIn(rawFlag).some(copyVariable))
      )
        pin(flag);
    }
  }
  if (MAKE_FLAGS.test(expanded)) unread = true;
  for (const value of [...projectNamesIn(makefile), ...projectNamesIn(expanded)]) pin(value);

  const readText: string[] = [expanded];
  for (const run of runPaths(expanded, input.files)) {
    const text = input.scriptTexts.get(run.path);
    if (!run.tracked || text === undefined || runsAnother(run.path, text, input.files)) {
      unread = true;
      continue;
    }
    readText.push(text);
    for (const value of projectNamesIn(text)) pin(value);
    // A script that runs make or another runner hands the start to a file Notice did not follow.
    if (
      text
        .split('\n')
        .some((l) => SUB_MAKE.test(l.trim()) || OTHER_RUNNER.test(l.trim()) || MAKE_FLAGS.test(l))
    )
      unread = true;
  }
  const pinned = names.length > 0;
  return {
    copyAware: (branches || namedFromVariable) && !unread && !pinned,
    unread,
    mentionsCompose: readText.some((text) => /\bcompose\b/.test(text)),
    names: [...new Set(names)],
  };
}
