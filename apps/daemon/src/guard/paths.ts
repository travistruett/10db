import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, matchesGlob, parse, relative, resolve, sep } from 'node:path';
import type { AreaDef, HazardDef } from '@10db/contracts';

const MAX_LINK_HOPS = 40;
const MAX_PATH_LENGTH = 4096;
const MAX_PATH_PARTS = 1024;

/** The refusal for a path too long to judge; it does not repeat the path. */
export const OVER_LONG_PATH_REFUSAL =
  'A path over 4096 characters or 1024 parts is never judged; 10db refuses it.';

/** Whether `p` is longer than any path the judges resolve, in characters or in parts. */
export function isOverLongPath(p: string): boolean {
  return p.length > MAX_PATH_LENGTH || p.split(sep).length > MAX_PATH_PARTS;
}

/** Whether the file system folds case, so `PACKAGE.JSON` and `package.json` are the same file. */
const CASE_INSENSITIVE = process.platform === 'darwin' || process.platform === 'win32';

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/** A path cannot be resolved the way the kernel would: a link loop, or `..` past a missing part. */
export class PathResolutionError extends Error {
  override readonly name = 'PathResolutionError';
}

/**
 * Resolves `p` the way the kernel opens it, without requiring it to exist. A resolved directory
 * and a stack of the components that remain (the next one on top) are kept: `.` is skipped, `..`
 * goes to the resolved directory's parent, and a link's target components go on top of the stack
 * (an absolute target restarts at its root). A link, even a dangling one, is therefore followed
 * through its target, and a `..` inside a link target applies to where the link really leads.
 * Components after the first missing one are appended as written; a `..` among them throws, as the
 * kernel would fail it. A path that cannot be examined (EACCES, ENOTDIR) or loops through links
 * throws, and so does one longer than `isOverLongPath` allows.
 */
function resolveThroughLinks(p: string): string {
  if (isOverLongPath(p)) throw new PathResolutionError('a path is too long to resolve');
  let directory = parse(p).root;
  const stack = p.slice(directory.length).split(sep).reverse();
  let hops = 0;
  for (let part = stack.pop(); part !== undefined; part = stack.pop()) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      directory = dirname(directory);
      continue;
    }
    const next = join(directory, part);
    let isLink: boolean;
    try {
      isLink = lstatSync(next).isSymbolicLink();
    } catch (error) {
      if (!isMissing(error)) throw error;
      const tail = [part, ...stack.reverse()].filter((name) => name !== '' && name !== '.');
      if (tail.includes('..')) {
        throw new PathResolutionError(`${p} climbs with .. past a part that does not exist`);
      }
      return join(realpathSync.native(directory), ...tail);
    }
    if (!isLink) {
      directory = next;
      continue;
    }
    hops += 1;
    if (hops > MAX_LINK_HOPS) throw new PathResolutionError(`${p} passes through too many links`);
    const target = readlinkSync(next);
    if (isAbsolute(target)) directory = parse(target).root;
    stack.push(...target.slice(parse(target).root.length).split(sep).reverse());
  }
  return realpathSync.native(directory);
}

/** The real path `p` names, following links through every existing component; `p` need not exist. Throws when a component cannot be examined (EACCES, ENOTDIR), a `..` follows a missing part, links loop, or `p` is too long. */
export function realPathOf(p: string): string {
  return resolveThroughLinks(p);
}

/**
 * The repo-relative paths a file path names, read both ways: as the kernel opens it (links resolve
 * as they are met, and `..` follows them), and with `..` collapsed as text first. Inside only when
 * both readings are inside; a path that cannot be examined (not a directory, no permission, a link
 * loop, `..` past a missing part) is treated as outside.
 */
export function resolveInRepoReadings(
  repoPath: string,
  filePath: string,
): { inside: true; rels: string[] } | { inside: false } {
  try {
    const root = realpathSync.native(repoPath);
    const base = resolve(repoPath);
    const readings = [
      resolveThroughLinks(isAbsolute(filePath) ? filePath : `${base}${sep}${filePath}`),
      resolveThroughLinks(resolve(base, filePath)),
    ];
    const rels: string[] = [];
    for (const target of readings) {
      const rel = relative(root, target);
      if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        return { inside: false };
      }
      if (!rels.includes(rel)) rels.push(rel);
    }
    return { inside: true, rels };
  } catch {
    return { inside: false };
  }
}

/** The path relative to the repo when every reading of `filePath` is inside it (see `resolveInRepoReadings`). */
export function resolveInRepo(
  repoPath: string,
  filePath: string,
): { inside: true; rel: string } | { inside: false } {
  const where = resolveInRepoReadings(repoPath, filePath);
  const [rel] = where.inside ? where.rels : [];
  return rel === undefined ? { inside: false } : { inside: true, rel };
}

/** Folds a path's spelling the way the file system does: Unicode NFC, and lowercase where case is folded. */
export function foldPathCase(text: string): string {
  const composed = text.normalize('NFC');
  return CASE_INSENSITIVE ? composed.toLowerCase() : composed;
}

const fold = foldPathCase;

const SECRET_FILE_PREFIX = foldPathCase('.env');

/**
 * The endings that mark a `.env*` name as a template: placeholders, committed to be shared. The one list for
 * the sandbox, commits and the watcher's stray cards
 * (`decisions/2026-12-03-an-env-template-raises-no-stray-card.md`).
 */
const TEMPLATE_ENDINGS = ['.example', '.sample', '.template', '.dist'].map(foldPathCase);

/**
 * Whether a file name ends as a `.env*` template does (`.env.example`, `.env.local.sample`, `.env.template`,
 * `.env.dist`), folded the way the file system folds names. Only the ending counts, so `.env.example.local`
 * is no template.
 */
export function isEnvTemplateName(name: string): boolean {
  const folded = foldPathCase(name);
  return TEMPLATE_ENDINGS.some((ending) => folded.endsWith(ending));
}

/**
 * Whether a file name is one the sandbox treats as secret: `.env` and every name after it, folded the way
 * the file system folds names, so `.ENV` is caught where it is the same file. A template (`isEnvTemplateName`)
 * is not one: a project's tools read it where `.env` is closed
 * (`decisions/2026-11-24-an-env-template-is-not-a-secret.md`).
 */
export function isSecretFileName(name: string): boolean {
  return foldPathCase(name).startsWith(SECRET_FILE_PREFIX) && !isEnvTemplateName(name);
}

/**
 * The real paths an absolute path names on each reading that resolves: as the kernel opens it, and
 * with `..` collapsed as text first. `complete` is false when a reading cannot be resolved (a `..`
 * after a missing part, a link loop, a part that cannot be examined).
 */
export function realPathReadings(p: string): {
  readonly paths: string[];
  readonly complete: boolean;
} {
  const paths: string[] = [];
  let complete = true;
  for (const reading of [p, resolve(p)]) {
    try {
      const real = resolveThroughLinks(reading);
      if (!paths.includes(real)) paths.push(real);
    } catch {
      complete = false;
    }
  }
  return { paths, complete };
}

function contains(root: string, path: string): boolean {
  const rel = relative(fold(root), fold(path));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Whether `target` is `dir` itself (a file counts) or inside it on some reading of each (see
 * `realPathReadings`), following links as a write would. Pass `target` with its `..` as written.
 */
export function isWithin(dir: string, target: string): boolean {
  const roots = realPathReadings(dir).paths;
  return realPathReadings(target).paths.some((path) => roots.some((root) => contains(root, path)));
}

/** Whether every reading of `target` is inside `dir`; false when a reading cannot be resolved. */
export function isWithinOnEveryReading(dir: string, target: string): boolean {
  const roots = realPathReadings(dir).paths;
  const readings = realPathReadings(target);
  return (
    readings.complete &&
    readings.paths.length > 0 &&
    readings.paths.every((path) => roots.some((root) => contains(root, path)))
  );
}

/** Stands in for a dot while an area glob is matched, so `*`, `?` and `**` read a dot name like any other. */
const DOT = '';

/**
 * Whether a path has a `.git` part, in any letter case the file system folds: a repository's git
 * state (a `.git` folder or a submodule's gitfile), at any depth. No area covers one, no `rm -r`
 * removes one and no edit writes one.
 */
export function hasGitPart(path: string): boolean {
  return path.split(/[\\/]/).some((part) => foldPathCase(part) === '.git');
}

/**
 * Whether an area glob covers `path`. Node's `matchesGlob` has no `dot` option and lets no `*` or
 * `**` match a name that starts with a dot, so both sides are matched with every dot swapped for a
 * private-use character: `**` then covers `.gitignore` and `.github/**` while `.github` stays literal.
 * A path with a `.git` part is in no area, so a claim never reaches git internals (hooks, config).
 */
export function areaMatches(path: string, glob: string): boolean {
  if (hasGitPart(path)) return false;
  if (path.includes(DOT) || glob.includes(DOT)) return matchesGlob(path, glob);
  return matchesGlob(path.replaceAll('.', DOT), glob.replaceAll('.', DOT));
}

/**
 * The areas and hazards a repo-relative path falls in. An area glob covers dot names (`**` takes in
 * `.gitignore`); a hazard glob does not, as `matchesGlob` reads it.
 *
 * The catch-all area (`catchAll`) is in the list only when no other area matches the path, even if
 * its own globs match it; a path with a `.git` part is in no area, the catch-all's included. A
 * project with no catch-all lists exactly the areas whose globs match.
 */
export function classifyPath(
  rel: string,
  areas: readonly AreaDef[],
  hazards: readonly HazardDef[],
): { areas: string[]; hazards: string[] } {
  const path = fold(rel);
  const hits = (defs: readonly AreaDef[], matches: (path: string, glob: string) => boolean) =>
    defs.filter((d) => d.globs.some((g) => matches(path, fold(g)))).map((d) => d.name);
  const ordinary = areas.filter((a) => a.catchAll !== true);
  const held = hits(ordinary, areaMatches);
  const rest = areas.find((a) => a.catchAll === true);
  const fallsThrough = held.length === 0 && rest !== undefined && !hasGitPart(path);
  return {
    areas: fallsThrough ? [rest.name] : held,
    hazards: hits(hazards, matchesGlob),
  };
}
