import { z } from 'zod';

/**
 * The keys of the builder's global git config an approved commit or merge carries into the
 * sandbox: who the commit is by, and how git writes the commit and the merge. Never a URL rewrite,
 * an HTTP header, a credential helper, an include or a signing key: those hold or reach secrets, and
 * a hook reads every key carried here.
 */
export const CARRIED_GLOBAL_KEYS = [
  'user.name',
  'user.email',
  'user.useconfigonly',
  'author.name',
  'author.email',
  'committer.name',
  'committer.email',
  'core.hookspath',
  'core.autocrlf',
  'core.eol',
  'core.safecrlf',
  'core.quotepath',
  'commit.cleanup',
  'commit.status',
  'commit.verbose',
  'merge.ff',
  'merge.log',
  'merge.conflictstyle',
  'i18n.commitencoding',
] as const;
export type CarriedGlobalKey = (typeof CARRIED_GLOBAL_KEYS)[number];

const carried: ReadonlySet<string> = new Set(CARRIED_GLOBAL_KEYS);
const isCarried = (key: string): key is CarriedGlobalKey => carried.has(key);

/**
 * One entry of `git config -z --list`: the key, a newline and the value, or the key alone for a
 * variable set with no `=`, which reads as true.
 */
const ListedEntry = z.string().transform((entry) => {
  const at = entry.indexOf('\n');
  return at === -1
    ? { key: entry, value: null }
    : { key: entry.slice(0, at), value: entry.slice(at + 1) };
});

/** A value as a config file spells it: quoted, with what git unquotes escaped. */
function quoted(value: string): string {
  const escaped = value
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('\n', '\\n')
    .replaceAll('\t', '\\t')
    .replaceAll('\b', '\\b');
  return `"${escaped}"`;
}

/**
 * The config file an approved call's git reads as its global one, from what
 * `git config --global --includes -z --list` printed: each carried key's last value, as git takes
 * it, and nothing else.
 */
export function carriedGlobalConfig(listing: string): string {
  const entries = z.array(ListedEntry).parse(listing.split('\0').filter((entry) => entry !== ''));
  const last = new Map<CarriedGlobalKey, string | null>();
  for (const { key, value } of entries) {
    const name = key.toLowerCase();
    if (isCarried(name)) last.set(name, value);
  }
  const sections = new Map<string, string[]>();
  for (const key of CARRIED_GLOBAL_KEYS) {
    if (!last.has(key)) continue;
    const value = last.get(key) ?? null;
    const [section = '', variable = ''] = key.split('.');
    const lines = sections.get(section) ?? [];
    lines.push(value === null ? `\t${variable}` : `\t${variable} = ${quoted(value)}`);
    sections.set(section, lines);
  }
  const text = [...sections].map(([section, lines]) => [`[${section}]`, ...lines, ''].join('\n'));
  return text.join('');
}
