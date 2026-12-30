// Git writes in a throwaway repository in the session's temp folder: what a test suite does, and a
// session may type. A call counts only when the command itself names the folder git works in, inside
// the temp folder, so the answer never rests on where an earlier call left the shell. The sandbox is
// what keeps the checkout's git state closed; this only says which calls the git rules leave alone.
import { isAbsolute } from 'node:path';
import { abbreviates } from './git-rules';
import { isWithinOnEveryReading, joinedAsWritten } from './paths';
import { parseShell, redirectionSpan, type ShellSegment } from './shell-words';

const VERBS: ReadonlySet<string> = new Set([
  'add',
  'branch',
  'checkout',
  'cherry-pick',
  'clone',
  'commit',
  'config',
  'fetch',
  'init',
  'merge',
  'mv',
  'pull',
  'push',
  'rebase',
  'remote',
  'reset',
  'restore',
  'revert',
  'rm',
  'stash',
  'switch',
  'tag',
]);
/** Verbs that take an address as well as a path. */
const REMOTE_VERBS: ReadonlySet<string> = new Set(['clone', 'fetch', 'pull', 'push', 'remote']);
/** Verbs whose `-m` is a message, which names no path. */
const MESSAGE_VERBS: ReadonlySet<string> = new Set(['commit', 'merge', 'tag']);
/** Options of `init` and `clone` that take the next word, so it is not the folder they write. */
const VALUE_FLAGS: Readonly<Record<string, ReadonlySet<string>>> = {
  init: new Set(['-b', '--initial-branch', '--object-format', '--ref-format', '--template']),
  clone: new Set([
    '-b',
    '--branch',
    '-o',
    '--origin',
    '--depth',
    '-j',
    '--jobs',
    '--reference',
    '--template',
  ]),
};
/** Options that name a program to run, or put the repository's state in another folder. */
const REFUSED_FLAGS = [
  '--exec',
  '--receive-pack',
  '--upload-pack',
  '--upload-archive',
  '--separate-git-dir',
];
/** Settings a test repository sets; none runs a program or points git elsewhere. */
const SAFE_KEYS: ReadonlySet<string> = new Set([
  'user.name',
  'user.email',
  'init.defaultbranch',
  'commit.gpgsign',
  'tag.gpgsign',
  'maintenance.auto',
  'gc.auto',
  'receive.autogc',
  'core.autocrlf',
]);
const CONFIG_WRITE_FLAGS: ReadonlySet<string> = new Set(['--local', '--add', '--replace-all']);
const PLAIN_GLOBALS: ReadonlySet<string> = new Set(['--no-pager', '--bare', '--no-optional-locks']);
/** Words that may move the shell, or run text that does. */
const MOVERS: ReadonlySet<string> = new Set(['cd', 'chdir', 'pushd', 'popd', 'eval', 'source']);

const TMPDIR_REF = /\$TMPDIR(?![A-Za-z0-9_])|\$\{TMPDIR\}/g;
/** What stays filled in at run time once `$TMPDIR` is read. */
const STILL_DYNAMIC = /[$`*?[\]{}~]/;
/** Git's variables that say who wrote a commit or skip config files; any other may move git. */
const HARMLESS_ENV =
  /\bGIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL|DATE)=|\bGIT_CONFIG_NOSYSTEM=|\bGIT_CONFIG_GLOBAL=\/dev\/null\b/g;
const HARMLESS_ASSIGNMENT =
  /^(?:GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL|DATE)=|GIT_CONFIG_NOSYSTEM=|GIT_CONFIG_GLOBAL=\/dev\/null$)/;
/** A URL other than `file:`, a remote helper, or scp's `user@host:` and `host.tld:`. */
const REMOTE_ADDRESS = /^(?!file:)[a-z][a-z0-9+.-]*:\/\/|::|^[^/]*@[^/]*:|^[\w-]+(?:\.[\w-]+)+:/i;
/** A quoted string, whose braces and parentheses group nothing. */
const QUOTED = /'[^']*'|"(?:\\.|[^"\\])*"/g;

/** A segment's words without its redirections; null for one the shell fills in beyond `$TMPDIR`. */
function literalWords(segment: ShellSegment, expand: string | null): (string | null)[] {
  const words: (string | null)[] = [];
  for (let at = 0; at < segment.words.length;) {
    const span = segment.angledWords[at] === true ? redirectionSpan(segment.words, at) : 0;
    if (span > 0) {
      at += span;
      continue;
    }
    const word = segment.words[at] ?? '';
    if (segment.dynamicWords[at] !== true) words.push(word);
    else {
      // Unquoted, a temp folder with a space in its path would be split into two words.
      const whole = segment.singleWords[at] === true || !/\s/.test(expand ?? '');
      const read = expand === null || !whole ? word : word.replaceAll(TMPDIR_REF, () => expand);
      words.push(STILL_DYNAMIC.test(read) ? null : read);
    }
    at += 1;
  }
  return words;
}

/** `path` from `folder`, its `..` kept; null when it is relative and the folder is not known. */
function from(folder: string | null, path: string): string | null {
  if (isAbsolute(path)) return path;
  return folder === null ? null : joinedAsWritten(folder, path);
}

function within(tempDir: string, path: string | null): boolean {
  return path !== null && isWithinOnEveryReading(tempDir, path);
}

/** Whether a word may name a place outside the folder git works in. */
function leadsElsewhere(word: string): boolean {
  return /^(?:\/|~|file:)/i.test(word) || word.split('/').includes('..');
}

/** Whether a word names nothing outside the temp folder, and no other machine for a remote verb. */
function staysInside(tempDir: string, folder: string | null, verb: string, word: string): boolean {
  if (REMOTE_VERBS.has(verb) && REMOTE_ADDRESS.test(word)) return false;
  if (!leadsElsewhere(word)) return true;
  const path = word.replace(/^file:(?:\/\/)?/i, '');
  if (path.startsWith('~') || (path !== word && !isAbsolute(path))) return false;
  return within(tempDir, from(folder, path));
}

function refusedFlag(verb: string, flag: string): boolean {
  if (REFUSED_FLAGS.some((option) => abbreviates(flag, option))) return true;
  // clone's `-c` sets config and `-u` names a program; rebase's `-x` runs one.
  if (verb === 'clone') return abbreviates(flag, '--config') || /^-[^-]*[cu]/.test(flag);
  return verb === 'rebase' && /^-[^-]*x/.test(flag);
}

/** Whether `git <verb> <args>`, run in `folder`, writes only inside the temp folder. */
function writesInside(
  tempDir: string,
  folder: string | null,
  verb: string,
  args: readonly string[],
): boolean {
  const flags: string[] = [];
  const positionals: string[] = [];
  let options = true;
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at] ?? '';
    if (options && arg === '--') {
      options = false;
    } else if (options && arg.startsWith('-')) {
      if (MESSAGE_VERBS.has(verb)) {
        if (arg === '--message' || /^-[a-zA-Z]*m$/.test(arg)) {
          at += 1;
          continue;
        }
        if (arg.startsWith('--message=') || /^-[a-zA-Z]*m./.test(arg)) continue;
      }
      if (refusedFlag(verb, arg)) return false;
      flags.push(arg);
      const equals = arg.indexOf('=');
      const attached = equals === -1 ? null : arg.slice(equals + 1);
      if (attached !== null && !staysInside(tempDir, folder, verb, attached)) return false;
      if (VALUE_FLAGS[verb]?.has(arg) === true) {
        at += 1;
        if (!staysInside(tempDir, folder, verb, args[at] ?? '')) return false;
      }
    } else {
      if (!staysInside(tempDir, folder, verb, arg)) return false;
      positionals.push(arg);
    }
  }
  const [first, second] = positionals;
  if (verb === 'config') {
    const set = positionals.length === 2 && SAFE_KEYS.has((first ?? '').toLowerCase());
    if (!set || !flags.every((flag) => CONFIG_WRITE_FLAGS.has(flag))) return false;
  }
  if (verb === 'init') return within(tempDir, first === undefined ? folder : from(folder, first));
  if (verb === 'clone') {
    if (first === undefined) return false;
    // A relative source is read from the folder too, and a link there may lead out.
    const source = first.replace(/^file:(?:\/\/)?/i, '');
    if (!within(tempDir, from(folder, source))) return false;
    return within(tempDir, second === undefined ? folder : from(folder, second));
  }
  return within(tempDir, folder);
}

/** Whether a segment is a plain `git` call that writes only inside the temp folder. */
function isThrowawayCall(
  tempDir: string,
  folder: string | null,
  words: readonly (string | null)[],
): boolean {
  if (!words.every((word) => word !== null)) return false;
  let at = 0;
  while (HARMLESS_ASSIGNMENT.test(words[at] ?? '')) at += 1;
  if (words[at] !== 'git') return false;
  let runsIn = folder;
  for (at += 1; (words[at] ?? '').startsWith('-'); at += 1) {
    const option = words[at] ?? '';
    const value = words[at + 1] ?? '';
    if (option === '-C') {
      runsIn = from(runsIn, value);
      at += 1;
    } else if (option === '-c') {
      if (!SAFE_KEYS.has((value.split('=')[0] ?? '').toLowerCase())) return false;
      at += 1;
    } else if (!PLAIN_GLOBALS.has(option)) return false;
  }
  const verb = words[at] ?? '';
  return VERBS.has(verb) && writesInside(tempDir, runsIn, verb, words.slice(at + 1));
}

/**
 * The segments of `parseShell(command)` that are git calls working only inside `tempDir`. A folder is
 * named by `git -C`, by the path `init` or `clone` writes, or by a `cd` earlier in the same `&&` chain.
 */
export function throwawayGit(command: string, tempDir: string): ReadonlySet<number> {
  const found = new Set<number>();
  const { segments, certain } = parseShell(command);
  if (!certain || command.replaceAll(HARMLESS_ENV, '').includes('GIT_')) return found;
  // A group or subshell hides which `||` or `|` a later command hangs on.
  const bare = command.replaceAll(TMPDIR_REF, '').replaceAll(QUOTED, '');
  if (/[(){}]/.test(bare)) return found;
  // `$TMPDIR` is read only where the command names the variable no other way, so never sets it.
  const expand = command.replaceAll(TMPDIR_REF, '').includes('TMPDIR') ? null : tempDir;
  let folder: string | null = null;
  let movedByCd = false;
  // No `||` or `|` since the last `;`, `&` or newline, so a `cd` here runs before what follows its `&&`.
  let unconditional = true;
  let previous = '';
  for (const [index, segment] of segments.entries()) {
    if (previous === '||' || previous === '|') unconditional = false;
    else if (previous !== '&&') unconditional = true;
    if (movedByCd && previous !== '&&') {
      folder = null;
      movedByCd = false;
    }
    previous = segment.separator;
    const words = literalWords(segment, expand);
    const [head, to] = words;
    if (head === 'cd' && words.length === 2 && typeof to === 'string' && !/^[-~]/.test(to)) {
      folder = unconditional && segment.separator === '&&' ? from(folder, to) : null;
      movedByCd = true;
    } else if (segment.wordsCertain && segment.bracesCertain) {
      if (isThrowawayCall(tempDir, folder, words)) found.add(index);
      else if (head === '.' || words.some((word) => word !== null && MOVERS.has(word))) {
        folder = null;
      }
    } else folder = null;
  }
  return found;
}
