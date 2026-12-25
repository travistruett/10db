import { realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isOpenBaseSecretName, readAccess, type FileAccessContext } from '../sandbox';
import { readRepoConfigFile, RepoConfigFileError, REPO_CONFIG_MAX_BYTES } from '../sessions';
import { readCheckoutFile } from './checkout-file';
import { stripBlockComments } from './html-comments';

/** The most hops from a root file that an `@` import is followed. */
export const IMPORT_MAX_DEPTH = 4;

export interface ImportRules {
  /** Judges each target as the session's own file tools would. */
  readonly fileAccess: FileAccessContext;
  /** Every root a lane can write: a registered checkout or a lane root. */
  readonly laneWritable: readonly string[];
}

const FENCE = /^\s*(`{3,}|~{3,})/;
const CODE_SPAN = /(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;
const IMPORT_TOKEN = /(^|\s)@(\S+)/g;

export function realOrSelf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

export function isAtOrUnder(path: string, root: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function hasSecretComponent(path: string): boolean {
  return path.split(sep).some((part) => part !== '' && isOpenBaseSecretName(part));
}

/** The lane-writable root that holds `path`, spelled or really, the most specific one. */
function rootHolding(path: string, roots: readonly string[]): string | null {
  const held = roots
    .map(realOrSelf)
    .concat(roots)
    .filter((root) => isAtOrUnder(path, root));
  return held.sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * Why the real path `real` may not be inlined, or null. The builder's own `~/.claude` markdown files come
 * along; anything else must be readable by the session's own file tools, so an import never reads what a
 * Read would refuse.
 */
export function importRefusal(real: string, rules: ImportRules): string | null {
  const claudeDir = join(rules.fileAccess.home, '.claude');
  if (
    real.endsWith('.md') &&
    [claudeDir, realOrSelf(claudeDir)].some((dir) => isAtOrUnder(real, dir)) &&
    !hasSecretComponent(real)
  )
    return null;
  const { access } = readAccess(real, rules.fileAccess);
  if (access === 'inside' || access === 'allowed') return null;
  if (access === 'ask') return "this session's reads are closed";
  return 'it is a secret or a protected file';
}

interface Walk {
  readonly checkout: string;
  readonly home: string;
  readonly rules: ImportRules;
  readonly seen: Set<string>;
  readonly imported: string[];
  room: number;
}

/** The text with each `@` import token in it, outside code, replaced by `replace`'s answer. */
function replaceTokens(text: string, replace: (spelled: string) => string): string {
  let fence: string | null = null;
  return text
    .split('\n')
    .map((line) => {
      const marker = FENCE.exec(line)?.[1];
      if (fence !== null) {
        if (marker?.startsWith(fence) === true) fence = null;
        return line;
      }
      if (marker !== undefined) {
        fence = marker;
        return line;
      }
      const masked = line.replace(CODE_SPAN, (span) => 'x'.repeat(span.length));
      let out = '';
      let last = 0;
      for (const match of masked.matchAll(IMPORT_TOKEN)) {
        const at = match.index + (match[1] ?? '').length;
        const word = line.slice(at + 1, at + 1 + (match[2] ?? '').length);
        const spelled = word.replace(/[.,)]+$/, '');
        if (spelled === '') continue;
        out += line.slice(last, at) + replace(spelled);
        last = at + 1 + spelled.length;
      }
      return out + line.slice(last);
    })
    .join('\n');
}

function leftOut(spelled: string, why: string): string {
  return `(10db left out @${spelled}: ${why})`;
}

function expandOne(
  walk: Walk,
  spelled: string,
  from: string,
  kind: 'yours' | 'project',
  depth: number,
): string {
  // An `@word` that names no file (a handle, `@types/node`, a folder) is prose, and stays as written.
  const verbatim = `@${spelled}`;
  const home = walk.home;
  const path = spelled.startsWith('~/')
    ? join(home, spelled.slice(2))
    : isAbsolute(spelled)
      ? resolve(spelled)
      : resolve(dirname(from), spelled);
  let real: string;
  try {
    real = realpathSync.native(path);
    if (!statSync(real).isFile()) return verbatim;
  } catch {
    return verbatim;
  }
  if (depth > IMPORT_MAX_DEPTH)
    return leftOut(spelled, `more than ${String(IMPORT_MAX_DEPTH)} imports deep`);
  if (walk.seen.has(real)) return '';
  if (hasSecretComponent(path)) return leftOut(spelled, 'it is a secret or a protected file');
  const refusal = importRefusal(real, walk.rules);
  if (refusal !== null) return leftOut(spelled, refusal);
  const roots = walk.rules.laneWritable;
  const pathRoot = rootHolding(path, roots);
  const realRoot = rootHolding(real, roots);
  if (kind === 'project') {
    const checkoutReal = realOrSelf(walk.checkout);
    if (!isAtOrUnder(path, checkoutReal) && !isAtOrUnder(path, walk.checkout))
      return leftOut(spelled, 'outside the project; Claude Code asks before importing it');
  }
  if (realRoot !== pathRoot) return leftOut(spelled, 'it leads into a folder a lane can write');
  const fromRoot = rootHolding(from, roots);
  if (fromRoot !== null && !isAtOrUnder(real, fromRoot))
    return leftOut(spelled, 'outside the folder it came from');
  let content: string | null;
  try {
    content =
      realRoot === null
        ? readRepoConfigFile(real)
        : (readCheckoutFile(
            realRoot,
            relative(realRoot, real),
            REPO_CONFIG_MAX_BYTES,
          )?.bytes.toString('utf8') ?? null);
  } catch (error) {
    if (error instanceof RepoConfigFileError) return leftOut(spelled, error.message);
    throw error;
  }
  if (content === null) return verbatim;
  const body = stripBlockComments(content).trim();
  if (body.length > walk.room)
    return leftOut(spelled, 'over the size 10db puts in a system prompt');
  walk.room -= body.length;
  walk.seen.add(real);
  walk.imported.push(real);
  return replaceTokens(body, (next) => expandOne(walk, next, real, kind, depth + 1));
}

/**
 * Inlines each `@path` import in `text`, as Claude Code does, to `IMPORT_MAX_DEPTH` hops, each real file once
 * per `seen`. A target the session's file tools would refuse, a missing one, one that leaves the folder a
 * lane-writable file came from, or one that doesn't fit `room` is replaced by one line saying so.
 */
export function expandImports(input: {
  readonly text: string;
  readonly from: string;
  readonly kind: 'yours' | 'project';
  readonly checkout: string;
  readonly home: string;
  readonly rules: ImportRules;
  readonly room: number;
  readonly seen: Set<string>;
}): { readonly text: string; readonly imported: readonly string[] } {
  const walk: Walk = {
    checkout: input.checkout,
    home: input.home,
    rules: input.rules,
    seen: input.seen,
    imported: [],
    room: input.room,
  };
  input.seen.add(input.from);
  const text = replaceTokens(input.text, (spelled) =>
    expandOne(walk, spelled, input.from, input.kind, 1),
  );
  return { text, imported: walk.imported };
}
