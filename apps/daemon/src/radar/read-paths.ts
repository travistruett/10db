import { InvalidError } from '@10db/contracts';
import { realpathSync } from 'node:fs';
import { isAbsolute, matchesGlob, relative, resolve } from 'node:path';
import { hasGitPart, isSecretFileName } from '../guard';

// The paths a topic asks its run to start from reach a session that has the web, so a path that names a secret or
// git's own state is refused wherever one is accepted and again where it is read.

const SENSITIVE_NAMES: ReadonlySet<string> = new Set([
  '.ssh',
  '.aws',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  'credentials.json',
]);
const SENSITIVE_KEY_NAME = /^id_(rsa|ed25519|ecdsa|dsa)$/;
/** Cloud credential files that are JSON: Google service accounts and ADC, OAuth client secrets, Claude's own. */
const SENSITIVE_JSON_NAME =
  /^(service[-_]?account.*|.*-adminsdk-.*|application_default_credentials|client_secrets?.*|\.credentials)\.json$/;
const SENSITIVE_ENDINGS = ['.pem', '.key', '.p12', '.pfx', '.keystore', '.jks'] as const;

/**
 * Whether a path, or a glob, names a key, credential or secret file or folder at any depth, in any letter case.
 * The sandbox's own secret rule covers the `.env` family; this adds the key and credential names a research run
 * has no reason to read. A glob that only matches broadly (`**`) names none.
 */
export function namesSensitiveFile(path: string): boolean {
  return path.split(/[\\/]/).some((part) => {
    // Unconditional, never the file system's own folding: `SERVER.PEM` is a key on every platform.
    const name = part.normalize('NFC').toLowerCase();
    return (
      isSecretFileName(part) ||
      isSecretFileName(name) ||
      SENSITIVE_NAMES.has(name) ||
      SENSITIVE_KEY_NAME.test(name) ||
      SENSITIVE_JSON_NAME.test(name) ||
      SENSITIVE_ENDINGS.some((ending) => name.endsWith(ending))
    );
  });
}

/** Why a path may not be a topic's read, or null when it may. */
export function refusedRead(path: string): string | null {
  const parts = path.split(/[\\/]/);
  if (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/.test(path))
    return 'a read is a path inside the project, not an absolute one';
  if (parts.some((part) => part === '..')) return 'a read may not leave the project';
  if (path.startsWith('~')) return 'a read is a path inside the project, not the home folder';
  // The guard folds case only where the file system does; a Radar read refuses `.GIT` everywhere.
  if (hasGitPart(path) || hasGitPart(path.normalize('NFC').toLowerCase()))
    return 'a read may not name git’s own files';
  if (targetRefused(path)) return 'a read may not name a key, credential or secret file';
  return null;
}

/** Refuses a list of reads that holds one it may not, naming it. */
export function checkReads(reads: readonly string[] | undefined): void {
  for (const path of reads ?? []) {
    const why = refusedRead(path);
    if (why !== null) throw new InvalidError(`Read "${path}" is refused: ${why}.`);
  }
}

/** Paths a glob must not be able to reach: one of each kind of file `namesSensitiveFile` and git's folder name. */
const SENSITIVE_SAMPLES = [
  '.env',
  '.env.local',
  '.ssh/id_rsa',
  'id_ed25519',
  'x.pem',
  'x.key',
  'x.p12',
  'x.pfx',
  '.npmrc',
  '.netrc',
  '.aws/credentials',
  'credentials.json',
  'service-account.json',
  'x-adminsdk-y.json',
  'application_default_credentials.json',
  'client_secret_x.json',
  '.credentials.json',
  '.git/config',
  '.git-credentials',
  'a/b/.env',
  'a/b/server.pem',
] as const;

/**
 * The globs a Grep `glob` stands for: Claude Code passes each piece split on whitespace, and on commas outside
 * braces, to ripgrep as its own `--glob`. Each is judged alone, or `*.ts,.npmrc` would pass as one string that
 * names nothing.
 */
export function globPieces(glob: string): string[] {
  const pieces: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of glob) {
    if (char === '{') depth += 1;
    if (char === '}') depth = Math.max(0, depth - 1);
    if (/\s/.test(char) || (char === ',' && depth === 0)) {
      if (current !== '') pieces.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current !== '') pieces.push(current);
  return pieces;
}

/**
 * Whether a Grep `glob` can reach a sensitive file through any of the globs it stands for. It fails closed on any
 * difference from Claude Code's own split: unbalanced braces are refused, and the pieces of a plain split on every
 * comma, brace and whitespace are judged as well as the brace-aware ones.
 */
export function grepGlobRefused(glob: string): boolean {
  // An escape or a bracket class is read whole by Claude Code's split and not by this one, so with a brace or a
  // comma in the glob the two could cut it differently; such a glob is refused rather than modelled.
  if (glob.includes('\\') || (glob.includes('[') && /[{},]/.test(glob))) return true;
  const opens = glob.match(/\{/g)?.length ?? 0;
  const closes = glob.match(/\}/g)?.length ?? 0;
  if (opens !== closes) return true;
  const plain = glob.split(/[\s,{}]+/).filter((piece) => piece !== '');
  // Bounded before expanding: at most 4 groups of 33 alternatives in all is a few thousand globs at worst.
  if ((glob.match(/\{/g)?.length ?? 0) > 4 || (glob.match(/,/g)?.length ?? 0) > 32) return true;
  const expansions = globPieces(glob).flatMap(expandBraces);
  if (expansions.length > MAX_EXPANSIONS) return true;
  return expansions.some(grepPieceRefused) || plain.some(tailRefused);
}

/** More alternatives than this is no search a run needs, and is refused rather than expanded. */
const MAX_EXPANSIONS = 64;

/**
 * Every glob a brace group stands for: `{src,docs}/**` is `src/**` and `docs/**`, so each alternative is judged
 * whole. Escapes and bracket classes never reach here beside a brace, so every brace is syntax.
 */
function expandBraces(glob: string): string[] {
  const open = glob.indexOf('{');
  if (open === -1) return [glob];
  let depth = 0;
  let start = open + 1;
  const alternatives: string[] = [];
  for (let index = open; index < glob.length; index += 1) {
    const char = glob[index];
    if (char === '{') depth += 1;
    else if (char === '}') depth -= 1;
    if ((char === ',' && depth === 1) || depth === 0) {
      alternatives.push(glob.slice(start, index));
      start = index + 1;
    }
    if (depth === 0) {
      const rest = glob.slice(index + 1);
      return alternatives
        .flatMap((alternative) => expandBraces(glob.slice(0, open) + alternative + rest))
        .slice(0, MAX_EXPANSIONS + 1);
    }
  }
  return [glob];
}

/**
 * One `--glob` a Grep hands ripgrep. A glob overrides .gitignore there, so a piece whose last segment is
 * wildcard-only (`*`, `src/**`) would reach every ignored secret: it is refused, since leaving the glob out runs the same search with .gitignore
 * kept and `path` narrows the folder.
 */
function grepPieceRefused(piece: string): boolean {
  if (targetRefused(piece)) return true;
  const bare = piece.replace(/^(?:!|\.?\/)+/, '');
  const last = bare.split(/[\\/]/).at(-1) ?? '';
  if (last === '' || WILDCARD_SEGMENT.test(last)) return true;
  // ripgrep matches a glob with no slash against file names at any depth, so `credentials` is `**/credentials`.
  return tailRefused(/[\\/]/.test(bare) ? bare : `**/${bare}`);
}

/**
 * Whether a glob, or any tail of its segments, can reach a sample: a folder in front (`config/*.json`, or
 * `.aws/credentials` under a folder) cannot carry it past samples that sit at the root.
 */
function tailRefused(piece: string): boolean {
  const segments = piece.replace(/^(?:!|\.?\/)+/, '').split(/[\\/]/);
  return segments.some((_, index) => {
    const tail = segments.slice(index).join('/');
    // A broad tail is matched too: `**/credentials` names `.aws/credentials`, and a glob overrides .gitignore.
    return targetRefused(tail) || (GLOB_CHARS.test(tail) && reachesSample(tail));
  });
}

/** Glob and extglob syntax; a target holding any is matched, and extglob groups are refused outright. */
const GLOB_CHARS = /[*?[\]{}()@+!]/;
const EXTGLOB = /[@+!*?]\(/;
/** A segment made only of wildcards: it names no file, so it says nothing about which one. */
const WILDCARD_SEGMENT = /^[*?]+$/;

/**
 * Whether a glob is broad: every segment is either only wildcards (`**`, `*`) or a literal name with no
 * wildcard (`src`, `docs`). `**`, `*`, `**\/*` and `src/**` are broad; `*.ts`, `**\/id_*` and `.s*\/*` are not,
 * since a wildcard beside literal text can be aimed at a name. A broad glob matches everything, so it is not
 * tested against the sensitive samples (its literal segments still are, by name).
 */
export function isBroadGlob(glob: string): boolean {
  return glob
    .split(/[\\/]/)
    .every((segment) => WILDCARD_SEGMENT.test(segment) || !GLOB_CHARS.test(segment));
}

/**
 * Whether a path or glob in a Read, Grep or Glob call reaches a key, credential or secret file or git's own
 * files. A literal path is judged by name. A glob that is not broad is matched, ignoring case and with dot names
 * included, against one sample of each sensitive kind, and refused if it can reach any.
 */
export function targetRefused(target: string): boolean {
  if (
    namesSensitiveFile(target) ||
    hasGitPart(target) ||
    hasGitPart(target.normalize('NFC').toLowerCase()) ||
    EXTGLOB.test(target)
  )
    return true;
  if (!GLOB_CHARS.test(target) || isBroadGlob(target)) return false;
  return reachesSample(target);
}

/** Whether a glob matches any sensitive sample, ignoring case and with dot names. */
function reachesSample(target: string): boolean {
  // ripgrep reads a leading `/` (Claude Code's form of `./`) as the search root and `!` as a negation; neither
  // changes which names the rest reaches, so both are dropped before matching.
  const glob = target
    .normalize('NFC')
    .toLowerCase()
    .replace(/^(?:!|\.?\/)+/, '');
  // `matchesGlob` lets no wildcard match a leading dot, so both sides swap dots for a private-use character.
  const swap = (text: string): string => text.replaceAll('.', '\uE000');
  return SENSITIVE_SAMPLES.some((sample) => matchesGlob(swap(sample), swap(glob)));
}

/**
 * Why a path inside the checkout may not be read because a link on the way leads somewhere it may not: the real
 * target is outside the checkout's real path, or its place in the checkout fails `refusedRead`. A path that does
 * not exist, or lies outside the checkout, is not judged here (the command just fails, or the sandbox's own rules
 * apply).
 */
export function linkRefusal(path: string, checkout: string): string | null {
  if (path === '' || /[*?[\]{}]/.test(path)) return null;
  const lexical = resolve(checkout, path);
  const inside = relative(checkout, lexical);
  if (inside.startsWith('..') || isAbsolute(inside)) return null;
  let real: string;
  let root: string;
  try {
    real = realpathSync(lexical);
    root = realpathSync(checkout);
  } catch {
    return null;
  }
  const within = relative(root, real);
  if (within.startsWith('..') || isAbsolute(within))
    return `${path} is a link that leads outside the project`;
  const refused = within === '' ? null : refusedRead(within);
  return refused === null ? null : `${path} is a link to ${within}: ${refused}`;
}
