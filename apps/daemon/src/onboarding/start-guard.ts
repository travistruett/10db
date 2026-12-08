import { posix } from 'node:path';
import { isDirectiveLine, parseRules } from '../trust';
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
  /** Project names the recipe passes literally with `-p` or `--project-name`. */
  readonly names: readonly string[];
}

const TENDB = /TENDB_\w+/;
const SCRIPT_EXTENSION = /\.(?:sh|bash|py|js|mjs|cjs|ts|rb|pl|php)$/;
const SHELL_TEST = /\bif\b|\[|\btest\b|&&|\|\||:[-+?=]/;
const INTERPRETER_ARGUMENT =
  /(?:\b(?:bash|sh|zsh|source|exec|python3?|node|ruby)\s+|(?<![\w.])\.\/)([\w./-]+)/g;
const PROJECT_FLAG = /(?:^|\s)(?:-p|--project-name)(?:\s+|=)(\S+)/;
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
        const text = line.trim();
        if (text.startsWith('endif')) frames.pop();
        else if (text.startsWith('else')) {
          if (/^else\s+if/.test(text)) frames[frames.length - 1] = tests(text);
        } else frames.push(tests(text));
        continue;
      }
      const set = /^\s*(?:(?:export|override)\s+)*([A-Za-z_]\w*)\s*[:?+!]*=\s*(.*)$/.exec(line);
      if (set !== null && (frames.some(Boolean) || tests(set[2] ?? ''))) derived.add(set[1] ?? '');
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

export function startGuard(input: StartGuardInput): StartGuard {
  const makefile = withoutMakeComments(input.makefile);
  const { recipe, unread: missing } = recipeOf(input, makefile);
  let unread = missing;
  // A make that runs make reads a Makefile Notice did not follow (`-C`, `-f`, `$(MAKE)`).
  if (
    recipe.split('\n').some((line) => /^\s*[@+-]*\s*(?:make\b|\$[({]MAKE[)}])/.test(line)) ||
    /\bmake\b[^\n]*\s(?:-C|-f|--directory|--file)\b/.test(recipe)
  )
    unread = true;
  const readText: string[] = [recipe];
  for (const run of runPaths(recipe, input.files)) {
    const text = input.scriptTexts.get(run.path);
    if (!run.tracked || text === undefined || runsAnother(run.path, text, input.files))
      unread = true;
    else readText.push(text);
  }
  const derived = [...derivedVariables(makefile)];
  const mentions = (line: string): boolean =>
    TENDB.test(line) || derived.some((name) => word(name).test(line));
  const names: string[] = [];
  let namedFromVariable = false;
  let branches = false;
  for (const line of recipe.split('\n')) {
    if (mentions(line) && (isDirectiveLine(line) || SHELL_TEST.test(line))) branches = true;
    // Only the flags of the compose command itself: `mkdir -p` and `next dev -p` beside it are not its name.
    const at = line.search(/\bcompose\b/);
    const flag =
      at < 0 ? undefined : PROJECT_FLAG.exec(line.slice(at).split(/&&|;|\|/, 1)[0] ?? '')?.[1];
    if (flag === undefined) continue;
    const value = flag.replace(/^['"]|['"]$/g, '');
    if (value.includes('$')) namedFromVariable = true;
    else names.push(value);
  }
  return {
    copyAware: (branches || namedFromVariable) && !unread,
    unread,
    mentionsCompose: readText.some((text) => /\bcompose\b/.test(text)),
    names,
  };
}
