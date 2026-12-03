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
  '.git/config',
  '.git-credentials',
  'a/b/.env',
  'a/b/server.pem',
] as const;

/**
 * A sensitive sample that a plain filter by file type also reaches, paired with an ordinary file of that type. A
 * glob that reaches both, such as `*.json`, picks files by type rather than aiming at the secret; a broad Grep with
 * no glob already reads the same files, so refusing it guards nothing. A glob that reaches only the sample, such as
 * `cred*.json`, is aimed at it and is refused.
 */
const ORDINARY_TWINS: ReadonlyMap<string, string> = new Map([['credentials.json', 'package.json']]);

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
 * included, against one sample of each sensitive kind, and refused if it can reach any that its ordinary twin of
 * the same file type does not show it to be filtering by type.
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
  const glob = target.normalize('NFC').toLowerCase();
  // `matchesGlob` lets no wildcard match a leading dot, so both sides swap dots for a private-use character.
  const swap = (text: string): string => text.replaceAll('.', '\uE000');
  const matches = (path: string): boolean => matchesGlob(swap(path), swap(glob));
  return SENSITIVE_SAMPLES.some((sample) => {
    const twin = ORDINARY_TWINS.get(sample);
    return matches(sample) && !(twin !== undefined && matches(twin));
  });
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
