import { posix } from 'node:path';
import { isDirectiveLine, parseRules } from '../trust';

// What a Makefile says that Notice records: its targets, the start variants it offers and the text a start
// command runs. Pure over the Makefile's text.

/** A start target that adds a compose profile when a variable is set: `make up EXTRAS=1` starts `extras`. */
export interface MakeVariant {
  readonly target: string;
  readonly variable: string;
  readonly profile: string;
}

const VARIABLE = /\$[({](\w+)[)}]/g;
const PROFILE = /--profile[=\s]+([\w-]+)/g;
const SCRIPT = /(?:^|[\s"'=(])((?:\.\/)?[\w./-]+\.(?:sh|py|js|mjs|cjs|ts|rb))(?=$|[\s"')])/g;

/** The most rules followed from a target to its prerequisites. */
const MAX_DEPTH = 8;

/** The target names, never a pattern, a special target or a variable's expansion. */
export function makeTargets(makefile: string): string[] {
  return [...parseRules(makefile).keys()].filter((name) => !/^[.]|[%$]/.test(name));
}

function variablesOf(line: string): string[] {
  return [...line.matchAll(VARIABLE)].flatMap((m) => m[1] ?? []);
}

/** The variable names a conditional directive line tests. */
function testedBy(line: string): string[] {
  const trimmed = line.trim();
  const defined = /^if(?:n?def)\s+(\w+)/.exec(trimmed);
  if (defined !== null) return [defined[1] ?? ''];
  return trimmed.startsWith('if') ? variablesOf(trimmed) : [];
}

/**
 * The start variants: a recipe line that passes `--profile <name>` and names a variable, else sits in a
 * conditional on one. The variable is the line's own when it names one, since a conditional around a whole
 * recipe (`ifdef IN_COPY`) is a different switch.
 */
export function makeVariants(makefile: string): MakeVariant[] {
  const found: MakeVariant[] = [];
  for (const [target, rules] of parseRules(makefile)) {
    if (/^[.]|[%$]/.test(target)) continue;
    for (const rule of rules) {
      const conditions: string[][] = [];
      for (const line of rule.recipe.split('\n')) {
        const trimmed = line.trim();
        if (isDirectiveLine(line)) {
          if (trimmed.startsWith('endif')) conditions.pop();
          else if (trimmed.startsWith('else')) conditions.push(conditions.pop() ?? []);
          else conditions.push(testedBy(line));
          continue;
        }
        // Only a line that brings a stack up: `down`, `logs` and `ps` pass the profile too.
        const profiles = /\bup\b/.test(line)
          ? [...line.matchAll(PROFILE)].flatMap((m) => m[1] ?? [])
          : [];
        if (profiles.length === 0) continue;
        const own = variablesOf(line);
        const variable = (own.length > 0 ? own : conditions.flat())[0];
        if (variable === undefined) continue;
        for (const profile of profiles) {
          if (
            !found.some(
              (v) => v.target === target && v.variable === variable && v.profile === profile,
            )
          )
            found.push({ target, variable, profile });
        }
      }
    }
  }
  return found;
}

/**
 * The Makefile as make reads it for rules: backslash-continued lines joined into one, and a whole-line comment
 * (a recipe's too) blanked. A trailing `#` is kept, since a `#` inside a quoted word or after a `$` is not a
 * comment and cutting there would hide text; readers that must not see a comment's words cut it themselves.
 */
export function withoutMakeComments(makefile: string): string {
  return makefile
    .replace(/\\\r?\n[ \t]*/g, ' ')
    .split('\n')
    .map((line) => (/^\s*[@+-]*\s*#/.test(line) ? '' : line))
    .join('\n');
}

/** A target's recipe and its prerequisites' recipes, followed to `MAX_DEPTH`. */
export function makeRecipe(makefile: string, target: string): string {
  const rules = parseRules(makefile);
  const seen = new Set<string>();
  const out: string[] = [];
  const visit = (name: string, depth: number): void => {
    if (seen.has(name) || depth > MAX_DEPTH) return;
    seen.add(name);
    for (const rule of rules.get(name) ?? []) {
      out.push(rule.recipe);
      for (const prerequisite of rule.prerequisites) visit(prerequisite, depth + 1);
    }
  };
  visit(target, 0);
  return out.join('\n');
}

/** The repository files a piece of text runs, by path, as far as `files` lists them. */
export function scriptsRun(text: string, files: ReadonlySet<string>, from = ''): string[] {
  const named = [...text.matchAll(SCRIPT)].flatMap((m) => {
    const path = posix.normalize(m[1] ?? '');
    return [path, posix.join(from, path)];
  });
  return [...new Set(named.filter((path) => files.has(path)))];
}

/** A shell line that reads another script into this one. */
const SOURCED = /^[ \t]*(?:source|\.)[ \t]+(.+?)[ \t]*$/gm;
/** The folder of the script itself, as a shell script writes it. */
const OWN_FOLDER =
  /\$\(dirname (?:--[ ])?["']?\$(?:\{BASH_SOURCE(?:\[0\])?\}|BASH_SOURCE|0)["']?\)/;

/** Each line of the script at `path` that sources a file of `files`, with that file's path. */
export function sourcedScripts(
  path: string,
  text: string,
  files: ReadonlySet<string>,
): { line: string; path: string }[] {
  const folder = posix.dirname(path);
  return [...text.matchAll(SOURCED)].flatMap((m) => {
    const named = (m[1] ?? '').replace(OWN_FOLDER, folder).replace(/["']/g, '');
    const found = [posix.normalize(named), posix.join(folder, named)].find((p) => files.has(p));
    return found === undefined || found === path ? [] : [{ line: m[0], path: found }];
  });
}

/** The target `make <words>` builds first: the first word that is no flag and no assignment. */
export function makeTargetOf(command: string): string | null {
  const words = command.trim().split(/\s+/);
  if (words[0] !== 'make') return null;
  return words.slice(1).find((w) => !w.startsWith('-') && !w.includes('=')) ?? 'all';
}

/** The `include`d makefile paths a Makefile names, one level, never a wildcard or a variable. */
export function includedMakefiles(makefile: string): string[] {
  return [...makefile.matchAll(/^-?include\s+(.+)$/gm)]
    .flatMap((m) => (m[1] ?? '').trim().split(/\s+/))
    .filter((path) => !/[$*?%]/.test(path) && !path.startsWith('/') && !path.startsWith('..'));
}
