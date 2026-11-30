import { lstatSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';

/**
 * A name as a case-insensitive file system compares it, on every platform: Seatbelt is judged as
 * folding case, and a reach check on Linux must agree with one on macOS.
 */
export function foldNameCase(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

/**
 * A read grant that opens many toolchain entries in one profile entry: `<base>` then `depth` segments
 * of `/*`, then one final segment. srt and Claude Code read `*` as `[^/]*`, `**` as `.*` and `[S]` as
 * one character of S, with no negation, ranges or braces here. The final segment is one of:
 * - `*`: any one name, matched exactly (a file opens, a dir only lists);
 * - `[S]*`: one name starting with a character of S, matched exactly;
 * - `[S]**`: such a name and everything under it;
 * - `P**`: a name starting with the text P and everything under it.
 * Nothing else is a read pattern, so a profile can hold no other glob in its reads.
 */
export type ReadPattern = { readonly base: string; readonly depth: number } & ReadPatternFinal;

/** The final segment of a read pattern. */
export type ReadPatternFinal =
  | { readonly final: 'any' }
  | { readonly final: 'set'; readonly chars: string; readonly deep: boolean }
  | { readonly final: 'prefix'; readonly prefix: string };

/** The characters a set may hold: none is a range, a separator or anything a regex reads in a set. */
const SET_CHARS = /^[A-Za-z0-9._]+$/;
/** A prefix is plain text: no glob or regex-escape character and no separator. */
const PREFIX = /^[^*?[\]{}\\/\n]+$/;
/** A plain base path: absolute, normalized, below the root, with no glob character. */
function isPlainBase(base: string): boolean {
  return (
    base.startsWith('/') &&
    !base.startsWith('//') &&
    base !== '/' &&
    !base.endsWith('/') &&
    base === posix.normalize(base) &&
    !/[*?[\]{}\\\n]/.test(base)
  );
}

/** True for a character a set may hold. */
export function isSetChar(char: string): boolean {
  return char.length === 1 && SET_CHARS.test(char);
}

/** True for text a prefix final may hold. */
export function isPrefixText(text: string): boolean {
  return PREFIX.test(text);
}

function finalSegment(pattern: ReadPattern): string {
  switch (pattern.final) {
    case 'any':
      return '*';
    case 'set':
      return `[${pattern.chars}]${pattern.deep ? '**' : '*'}`;
    case 'prefix':
      return `${pattern.prefix}**`;
  }
}

/** A malformed read pattern: a bug in the code that built it. */
export class ReadPatternError extends Error {
  override readonly name = 'ReadPatternError';
}

/** The profile entry for `pattern`. */
export function readPatternEntry(pattern: ReadPattern): string {
  const valid =
    isPlainBase(pattern.base) &&
    Number.isInteger(pattern.depth) &&
    pattern.depth >= 0 &&
    (pattern.final !== 'set' ||
      (SET_CHARS.test(pattern.chars) &&
        pattern.chars === [...new Set(pattern.chars)].sort().join(''))) &&
    (pattern.final !== 'prefix' || PREFIX.test(pattern.prefix));
  if (!valid) throw new ReadPatternError(`not a read pattern: ${JSON.stringify(pattern)}`);
  return `${pattern.base}${'/*'.repeat(pattern.depth)}/${finalSegment(pattern)}`;
}

function parseFinal(segment: string): ReadPatternFinal | null {
  if (segment === '*') return { final: 'any' };
  const set = /^\[([^\]]+)\](\*\*?)$/.exec(segment);
  if (set !== null) return { final: 'set', chars: set[1] ?? '', deep: set[2] === '**' };
  if (segment.endsWith('**')) return { final: 'prefix', prefix: segment.slice(0, -2) };
  return null;
}

/**
 * The read pattern `entry` spells, or null when it spells none. Parsing is strict: the pattern built
 * from what is read must spell `entry` exactly, so a set is sorted and holds each character once.
 */
export function parseReadPattern(entry: string): ReadPattern | null {
  const segments = entry.split('/');
  const firstGlob = segments.findIndex((segment) => /[*?[\]{}]/.test(segment));
  if (firstGlob < 1) return null;
  const base = segments.slice(0, firstGlob).join('/');
  const rest = segments.slice(firstGlob);
  const last = rest.at(-1);
  if (last === undefined || !rest.slice(0, -1).every((segment) => segment === '*')) return null;
  const final = parseFinal(last);
  if (final === null) return null;
  const pattern: ReadPattern = { base, depth: rest.length - 1, ...final };
  try {
    return readPatternEntry(pattern) === entry ? pattern : null;
  } catch {
    return null;
  }
}

/** Whether `name` matches the final segment, by exact case or, with `folded`, as the file system folds case. */
function finalMatches(pattern: ReadPattern, name: string, folded: boolean): boolean {
  const fold = (text: string): string => (folded ? foldNameCase(text) : text);
  switch (pattern.final) {
    case 'any':
      return name !== '';
    case 'set':
      // A set holds ASCII characters only, so each code unit is one character.
      return pattern.chars.split('').some((char) => fold(name).startsWith(fold(char)));
    case 'prefix':
      return fold(name).startsWith(fold(pattern.prefix));
  }
}

/** The names of `path` below `base`, or null when it doesn't lie under it. */
function namesBelow(path: string, base: string, folded: boolean): string[] | null {
  const fold = (text: string): string => (folded ? foldNameCase(text) : text);
  if (fold(path) === fold(base)) return [];
  if (!fold(path).startsWith(`${fold(base)}/`)) return null;
  return path.slice(base.length + 1).split('/');
}

/** Whether the profile entry for `pattern` opens `path` itself, as srt's regex matches it. */
export function readPatternMatches(pattern: ReadPattern, path: string): boolean {
  const names = namesBelow(path, pattern.base, false);
  if (names === null || names.length <= pattern.depth || names.some((name) => name === ''))
    return false;
  const deep = pattern.final === 'prefix' || (pattern.final === 'set' && pattern.deep);
  if (names.length > pattern.depth + 1 && !deep) return false;
  return finalMatches(pattern, names[pattern.depth] ?? '', false);
}

/**
 * Whether the grant can open `denied`, or anything a deny of it closes, comparing as the file system
 * folds case: the path itself or something under it matches, or it is a dir in the wildcard levels,
 * whose subtree the pattern reaches into. A denied path that holds the base is the caller's to judge.
 */
export function readPatternReaches(pattern: ReadPattern, denied: string): boolean {
  const names = namesBelow(denied, pattern.base, true);
  if (names === null) return false;
  if (names.length <= pattern.depth) return true;
  const name = names[pattern.depth] ?? '';
  const deep = pattern.final === 'prefix' || (pattern.final === 'set' && pattern.deep);
  return finalMatches(pattern, name, true) && (names.length === pattern.depth + 1 || deep);
}

/**
 * A deny that closes one path in every version below a base, a version installed later among them:
 * `<base>` then `depth` segments of `/*`, then plain names (`etc`, `lib/node_modules/npm/npmrc`). Its
 * only glob is a whole-segment `*`. It never goes into srt's settings, whose `denyRead` takes no glob;
 * the file tools' rules, their judge and Codex's deny entries take it.
 */
export interface SecretPattern {
  readonly base: string;
  readonly depth: number;
  readonly names: readonly string[];
}

/** The entry for `pattern`, or a `ReadPatternError` when its base or a name isn't plain. */
export function secretPatternEntry(pattern: SecretPattern): string {
  const valid =
    isPlainBase(pattern.base) &&
    Number.isInteger(pattern.depth) &&
    pattern.depth > 0 &&
    pattern.names.length > 0 &&
    pattern.names.every((name) => PREFIX.test(name) && name !== '.' && name !== '..');
  if (!valid) throw new ReadPatternError(`not a secret pattern: ${JSON.stringify(pattern)}`);
  return [pattern.base, ...Array<string>(pattern.depth).fill('*'), ...pattern.names].join('/');
}

/**
 * Whether a secret pattern's entry closes `path`: the path is what it names or lies under it, comparing
 * names as the file system folds case, each `*` segment matching one name.
 */
export function secretPatternCloses(entry: string, path: string): boolean {
  const want = entry.split('/');
  const have = path.split('/');
  if (have.length < want.length) return false;
  return want.every((segment, at) => {
    const name = have[at] ?? '';
    if (segment === '*') return name !== '';
    return foldNameCase(name) === foldNameCase(segment);
  });
}

function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isRealDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The paths the pattern opens now, for a runtime that takes no pattern, such as Codex's: each name the
 * final segment matches below the wildcard levels. Seatbelt matches the real path a command reaches, so
 * the wildcard levels go through real dirs only, never a link (an alias's contents open by the real
 * version's own spelling). A deep final opens each match whole; an exact final opens a file or link it
 * matches, never a dir, whose match only lists it.
 */
export function expandReadPattern(pattern: ReadPattern): string[] {
  let dirs = [pattern.base];
  for (let level = 0; level < pattern.depth; level += 1)
    dirs = dirs.flatMap((dir) =>
      entriesOf(dir)
        .map((name) => join(dir, name))
        .filter(isRealDirectory),
    );
  const deep = pattern.final === 'prefix' || (pattern.final === 'set' && pattern.deep);
  return dirs.flatMap((dir) =>
    entriesOf(dir)
      .filter((name) => finalMatches(pattern, name, false))
      .map((name) => join(dir, name))
      .filter((path) => deep || !isRealDirectory(path)),
  );
}
