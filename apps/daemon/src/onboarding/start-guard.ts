import { posix } from 'node:path';
import { isDirectiveLine, parseRules } from '../trust';
import { makeRecipe, makeTargetOf, withoutMakeComments } from './make-facts';
import { Origin, originsIn } from './script-variables';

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
  /** A compose command read names its project from a copy's variable, and none from one Notice can't follow. */
  readonly copyNamed: boolean;
  /** `COMPOSE_PROJECT_NAME` is set from a copy's variable, so a command with no project flag is the copy's too. */
  readonly copyProject: boolean;
  /** All that was read: the command as expanded, then each script. */
  readonly read: string;
}

/** The most a recipe line may grow when its variables are expanded. */
const EXPANDED_MAX_CHARS = 4096;
const EXPANDED_MAX_SUBSTITUTIONS = 200;
const TENDB = /TENDB_\w+/;
const SCRIPT_EXTENSION = /\.(?:sh|bash|py|js|mjs|cjs|ts|rb|pl|php)$/;
const SHELL_TEST = /\bif\b|\[|\btest\b|&&|\|\||:[-+?=]/;
const INTERPRETER_ARGUMENT =
  /(?:\b(?:bash|sh|zsh|source|exec|python3?|node|ruby)\s+|(?<![\w.])\.\/)([\w./-]+)/g;
/** A project flag, glued (`-pshop`) or not, after any delimiter; `--pull` and `mkdir`'s own `-p` look the same, so any pins. */
const PROJECT_FLAGS = /(?<![\w-])(?:-p|--project-name)["']?(?:\s*[=,]\s*|\s+|(?=[^\s=,"'-]))(\S+)/g;
/** The variables a value takes its text from: `$NAME`, `${NAME`, and `{name}` in a template. */
const VALUE_VARIABLES = /\$\{?([A-Za-z_]\w*)|\{([A-Za-z_]\w*)/g;
/** A project flag in an argument list whose value is an expression (`"--project-name", project`), not a text. */
const LISTED_EXPRESSION = /^(?:-p|--project-name)["']\s*,\s*(?![fFrRbB]{0,2}["'`])/;
const PROJECT_ASSIGNMENTS = /\bCOMPOSE_PROJECT_NAME[ \t]*[:?]?=[ \t]*(\S+)/g;
/** A runner Notice does not read the tasks of: whatever it runs is unseen. An install is not one. */
const OTHER_RUNNER =
  /^(?:(?:npm|pnpm|yarn|bun)\s+(?!(?:install|ci|i|add|fetch)\b)|(?:npx|bunx|just|task|tilt|foreman|overmind|honcho|nx|turbo)\b)/;
const SUB_MAKE = /^(?:(?:exec|sudo)\s+)?(?:make\b|\$[({]MAKE[)}])/;
const MAKE_FLAGS = /\bmake\b[^\n]*\s(?:-C|-f|--directory|--file)\b/;
/** The commands of a shell line: split where one ends and the next begins, outside quotes. */
function commandsOf(line: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote = '';
  for (const ch of line) {
    if (quote !== '') {
      if (ch === quote) quote = '';
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ';' || ch === '&' || ch === '|') {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  parts.push(current);
  return parts
    .map((c) => c.replace(/^\s*[@+-]*\s*(?:(?:then|do|else)\s+)?/, '').trim())
    .filter((c) => c !== '');
}
/** The words of a line that are code: a trailing comment is cut. */
const code = (line: string): string => line.replace(/(?<![$\\])\s#.*$/, '');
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
    // A definition that names itself would only grow when expanded; it is left undefined and reads unresolved.
    if (new RegExp(`\\$[({]${name}[)}]`).test(value)) continue;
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
  const derived = [...derivedVariables(makefile)];
  const copyVariable = (name: string): boolean =>
    name.startsWith('TENDB_') || derived.includes(name);
  // A value that is exactly a copy's variable names the copy's own project; anything else, written or not, is a pin.
  const copyValue = (value: string): boolean => {
    const bare = value.replace(/^['"]+|['"]+$/g, '');
    const m = /^\$[({]?(\w+)[)}]?$/.exec(bare);
    return m !== null && copyVariable(m[1] ?? '');
  };
  // A flag whose raw value is a derived variable stays the copy's even when the variable holds a literal too.
  const guarded = (raw: string): string =>
    raw.replace(new RegExp(PROJECT_FLAGS.source, 'g'), (whole: string, value: string) =>
      copyValue(value) ? whole.replace(value, '$(TENDB_COPY_NAME)') : whole,
    );
  // Make variables, until nothing changes (at most five passes), so `$(DC) up` is read as what it runs. A line that
  // grows past 4 KB or 200 substitutions stops there and counts as unread: a Makefile an agent wrote can double.
  const overflow = { value: false };
  const expand = (line: string): string => {
    let text = guarded(line);
    let substitutions = 0;
    for (let pass = 0; pass < 5; pass += 1) {
      const next = text.replace(/\$[({](\w+)[)}]/g, (whole, name: string) => {
        const value = defs.get(name);
        if (value === undefined) return whole;
        substitutions += 1;
        return value;
      });
      if (next === text) break;
      text = next;
      if (text.length > EXPANDED_MAX_CHARS || substitutions > EXPANDED_MAX_SUBSTITUTIONS) {
        overflow.value = true;
        return text.slice(0, EXPANDED_MAX_CHARS);
      }
    }
    return text;
  };
  const lines = recipe.split('\n').map((raw) => ({ raw, expanded: expand(raw) }));
  const expanded = lines.map((l) => l.expanded).join('\n');
  if (overflow.value) unread = true;
  const mentions = (line: string): boolean =>
    TENDB.test(line) || derived.some((name) => word(name).test(line));

  const names: string[] = [];
  const named = { copy: false, unseen: false, project: false };
  let branches = false;
  // `fromCopyScript`: a script that reads a TENDB_ variable builds its project name from it when the value is
  // interpolated (`f"amps-e2e-{id}"`), unless what it interpolates is only ever written out, or when an argument
  // list takes it from a variable that is set from one. A literal value there still pins.
  const pinsIn = (text: string, fromCopyScript = false): void => {
    const originOf = originsIn(text);
    const judged = (value: string, listed = false): Origin => {
      if (copyValue(value)) return Origin.Copy;
      if (!fromCopyScript) return Origin.Written;
      if (listed) return originOf(value) === Origin.Copy ? Origin.Copy : Origin.Written;
      if (!/[{$]/.test(value)) return Origin.Written;
      const origins = [...value.matchAll(VALUE_VARIABLES)].map((m) => originOf(m[1] ?? m[2] ?? ''));
      if (origins.includes(Origin.Copy)) return Origin.Copy;
      return origins.includes(Origin.Written) ? Origin.Written : Origin.Unseen;
    };
    const note = (origin: Origin, pin: string): void => {
      if (origin === Origin.Written) names.push(pin);
      else if (origin === Origin.Copy) named.copy = true;
      else named.unseen = true;
    };
    for (const m of text.matchAll(PROJECT_FLAGS)) {
      const value = m[1] ?? '';
      note(judged(value, LISTED_EXPRESSION.test(m[0])), value);
    }
    for (const m of text.matchAll(PROJECT_ASSIGNMENTS)) {
      const value = m[1] ?? '';
      const origin = judged(value);
      if (origin === Origin.Copy) named.project = true;
      note(origin, value.replace(/^['"]|['"]$/g, ''));
    }
  };
  const runsUnseen = (text: string): boolean =>
    commandsOf(text).some(
      (c) =>
        SUB_MAKE.test(c) ||
        OTHER_RUNNER.test(c) ||
        /^\$[({]\w+[)}]/.test(c) ||
        /^\$[({]call\b/.test(c),
    );

  for (const { raw, expanded: line } of lines) {
    if (runsUnseen(line)) unread = true;
    if (mentions(code(raw)) && (isDirectiveLine(raw) || SHELL_TEST.test(code(raw))))
      branches = true;
  }
  if (MAKE_FLAGS.test(expanded)) unread = true;
  // The start's own text: its recipe and prerequisites as expanded, and the top-level `COMPOSE_PROJECT_NAME`.
  pinsIn(expanded);
  const top = defs.get('COMPOSE_PROJECT_NAME');
  if (top !== undefined) pinsIn(`COMPOSE_PROJECT_NAME=${top}`);

  const readText: string[] = [expanded];
  for (const run of runPaths(expanded, input.files)) {
    const text = input.scriptTexts.get(run.path);
    if (!run.tracked || text === undefined || runsAnother(run.path, text, input.files)) {
      unread = true;
      continue;
    }
    readText.push(text);
    pinsIn(text, TENDB.test(text));
    // A script that runs make or another runner hands the start to a file Notice did not follow.
    if (text.split('\n').some((l) => runsUnseen(l) || MAKE_FLAGS.test(l))) unread = true;
  }
  const pinned = names.length > 0;
  return {
    copyAware: (branches || named.copy || named.unseen) && !unread && !pinned,
    unread,
    mentionsCompose: readText.some((text) => /\bcompose\b/.test(text)),
    names: [...new Set(names)],
    copyNamed: named.copy && !named.unseen,
    copyProject: named.project,
    read: readText.join('\n'),
  };
}
