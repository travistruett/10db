import { McpToolName } from '@10db/contracts';
import { withoutRedirections } from './shell-words';

/** A refusal; `write` marks a git command that changes the repository, a branch or a remote. */
export type GitVerdict = { readonly deny: string; readonly write?: true } | null;

/** Verbs that only read. Everything not listed here (and not `branch`) is refused. */
const READ_ONLY_GIT = new Set([
  'status',
  'diff',
  'log',
  'show',
  'blame',
  'rev-parse',
  'ls-files',
  'grep',
  'describe',
  'shortlog',
  'cat-file',
  'ls-tree',
  'rev-list',
  'check-attr',
  'check-ignore',
  'check-mailmap',
  'check-ref-format',
  'cherry',
  'count-objects',
  'diff-files',
  'diff-index',
  'diff-tree',
  'for-each-ref',
  'merge-base',
  'name-rev',
  'range-diff',
  'show-ref',
]);
const BRANCH_LISTING = new Set(['-a', '-r', '--list', '-v', '-vv', '--show-current']);
/** Flags that put `git branch` in list mode, where the words beside them are patterns or commits. */
const BRANCH_LIST_MODE = new Set([
  '--list',
  '--merged',
  '--no-merged',
  '--contains',
  '--no-contains',
]);
/** Global options that point git at another repository or change what config says. */
const REDIRECTING_OPTIONS = ['--git-dir', '--work-tree', '--namespace', '--config-env'];

/** Whether `git branch` with these words only lists: a bare name creates a branch outside list mode. */
function listsBranches(args: readonly string[]): boolean {
  let listMode = false;
  let named = false;
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at] ?? '';
    if (!arg.startsWith('-')) {
      named = true;
      continue;
    }
    const flag = arg.split('=')[0] ?? arg;
    if (BRANCH_LIST_MODE.has(flag)) listMode = true;
    // `--format` takes the next word, and does not put git in list mode.
    else if (flag === '--format') at += arg === flag ? 1 : 0;
    else if (!BRANCH_LISTING.has(arg)) return false;
  }
  return listMode || !named;
}

/** A ref name with nothing in it the shell expands, so it is one word whatever runs. */
const PLAIN_REF = /^[A-Za-z0-9_][\w./-]*$/;

/**
 * Whether a verb that can write is in the form that only lists. Each form is spelled out, and any
 * word it does not know leaves the command a write. A redirection counts as a word, since a quoted
 * `'>x'` looks the same here; it is dropped only where git refuses such an extra word.
 */
function onlyLists(verb: string, args: readonly string[]): boolean {
  const [first = '', ...rest] = args;
  switch (verb) {
    case 'stash':
      return first === 'list' || first === 'show';
    case 'worktree':
      return first === 'list';
    case 'reflog':
      return args.length === 0 || first === 'show';
    case 'remote':
      return (
        first === 'get-url' ||
        withoutRedirections(args).every((arg) => arg === '-v' || arg === '--verbose')
      );
    case 'tag':
      return (
        args.length === 0 ||
        ((first === '-l' || first === '--list') &&
          rest.every(
            (arg) => !arg.startsWith('-') || /^(?:-n\d*|--sort=.*|--format=.*)$/.test(arg),
          ))
      );
    case 'symbolic-ref': {
      // A second name is what the first one is pointed at.
      const names = args.filter((arg) => !['--short', '-q', '--quiet'].includes(arg));
      const [name = ''] = names;
      // git points HEAD only at a name under refs/, which no redirection is.
      const read = name === 'HEAD' ? withoutRedirections(names) : names;
      return read.length === 1 && PLAIN_REF.test(name);
    }
    default:
      return false;
  }
}

/** Flags of `git config` that leave a call with one key a read. */
const CONFIG_READ_FLAGS: ReadonlySet<string> = new Set([
  '--get',
  '--get-all',
  '--global',
  '--local',
  '--system',
  '--worktree',
  '--show-origin',
  '--show-scope',
  '-z',
  '--null',
  '--includes',
  '--bool',
  '--int',
  '--path',
]);
/** Ways to print settings nobody named, a stored token among them. */
const CONFIG_DUMPS: ReadonlySet<string> = new Set([
  '--list',
  '-l',
  '--get-regexp',
  '--get-urlmatch',
]);
/** A dotted key with nothing in it the shell expands: `user.$X` could become a key and a value. */
const CONFIG_KEY = /^[A-Za-z0-9][\w-]*\.(?:[\w./:@+-]+\.)?[A-Za-z][A-Za-z0-9-]*$/;
/** Keys that may hold a credential, such as `http.<url>.extraheader`. */
const CREDENTIAL_KEY = /extraheader|credential|pass|token|secret|cookie/i;

/**
 * Whether `git config` with these words reads: one key by name, with no flag but those known to
 * read. A key and a value, an edit or an unknown flag is a write. A read that may print a credential
 * is refused in its own words.
 */
function configVerdict(args: readonly string[], write: GitVerdict): GitVerdict {
  const [first = ''] = args;
  const explicit = first === 'get' || args.includes('--get') || args.includes('--get-all');
  const own = first === 'get' || first === 'list' ? args.slice(1) : args;
  // With no flag that says it reads, a word after the key is a value to write, `'>x'` too.
  const words = explicit ? withoutRedirections(own) : own;
  const flags = words.filter((word) => word.startsWith('-'));
  const names = words.filter((word) => !word.startsWith('-'));
  const dumps = first === 'list' || flags.some((flag) => CONFIG_DUMPS.has(flag));
  const known = (flag: string): boolean =>
    CONFIG_READ_FLAGS.has(flag) || CONFIG_DUMPS.has(flag) || /^--type=[a-z-]+$/.test(flag);
  if (!flags.every(known)) return write;
  const [key = ''] = names;
  if (!dumps && (names.length !== 1 || !CONFIG_KEY.test(key))) return write;
  if (dumps || CREDENTIAL_KEY.test(key)) {
    return {
      deny: 'git config that lists settings, or reads one that may hold a credential, is not allowed. Read one setting by its name, for example git config --get user.name.',
    };
  }
  return null;
}

/** Git accepts any unambiguous abbreviation of a long option, so `--open=x` means `--open-files-in-pager=x`. */
export function abbreviates(arg: string, option: string): boolean {
  const name = arg.split('=')[0] ?? arg;
  return name.startsWith('--') && name.length >= 3 && option.startsWith(name);
}

/** Read-only verbs still write files or run programs through a few options. */
function readOnlySideEffects(verb: string, args: readonly string[]): GitVerdict {
  if (args.some((a) => abbreviates(a, '--output'))) {
    return { deny: 'git --output writes a file and is not allowed.' };
  }
  // git grep bundles letters and context digits before -O (`-n1Osh`), so any short bundle
  // holding an O is denied rather than modelling the short-option grammar.
  if (
    verb === 'grep' &&
    args.some((a) => /^-[^-]*O/.test(a) || abbreviates(a, '--open-files-in-pager'))
  ) {
    return {
      deny: 'git grep -O runs a program and is not allowed. Any short option group containing O is refused; pass a pattern starting with O as its own argument, for example -e O.',
    };
  }
  return null;
}

/**
 * Git's own options that take the next word as their value, so the verb stands after it; the others
 * that do are refused outright.
 */
const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-C',
  '--attr-source',
  '--shallow-file',
  '--super-prefix',
]);

/**
 * Git in a managed session is an allowlist: read-only verbs, the listing forms of the others and a
 * `git config` that reads one setting. Anything else
 * changes the shared checkout, its config or a remote; commits go through the 10db commit tool,
 * and only the daemon pushes, to the URL pinned for the project.
 */
export function gitVerdict(words: readonly string[]): GitVerdict {
  let i = 1;
  while (i < words.length && (words[i] ?? '').startsWith('-')) {
    const flag = words[i] ?? '';
    if (REDIRECTING_OPTIONS.some((o) => flag === o || flag.startsWith(`${o}=`))) {
      return { deny: `git ${flag} points git at another repository or config and is not allowed.` };
    }
    if (flag === '-c') {
      return { deny: 'git -c can run commands through config and is not allowed.' };
    }
    i += VALUE_OPTIONS.has(flag) ? 2 : 1;
  }
  const verb = words[i] ?? '';
  const args = words.slice(i + 1);
  if (verb === '') return null;
  if (READ_ONLY_GIT.has(verb) || onlyLists(verb, args)) return readOnlySideEffects(verb, args);
  if (verb === 'commit') {
    return {
      deny: 'Direct git commit is not allowed. Use the 10db commit tool with explicit paths.',
      write: true,
    };
  }
  if (verb === 'branch') {
    return listsBranches(args)
      ? null
      : {
          deny: 'Creating or deleting branches is not allowed in the shared checkout.',
          write: true,
        };
  }
  if (verb === 'push')
    return { deny: 'Lanes never push; 10db pushes the work when it ships.', write: true };
  if (verb === 'restore' || verb === 'checkout')
    return {
      deny: `git ${verb} is not allowed. To put files back as last committed, call the 10db ${McpToolName.RestoreCommitted} tool with their paths.`,
      write: true,
    };
  const write: GitVerdict = {
    deny: `git ${verb} is not allowed. Only read-only git is allowed; commit through the 10db commit tool.`,
    write: true,
  };
  return verb === 'config' ? configVerdict(args, write) : write;
}
