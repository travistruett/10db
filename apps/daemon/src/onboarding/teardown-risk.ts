import { posix } from 'node:path';
import type { RepoFacts } from './repo-facts';
import { definitionsIn, Origin, originsIn } from './script-variables';
import type { StartGuard } from './start-guard';

// What a copy's teardown may delete of the builder's own stack, judged before any copy is made. A stack that is down
// with its volumes kept has no container, so nothing at the teardown's own time shows that its data is there. Compose's
// `down -v` deletes a volume with a fixed `name:` whoever made it, and one that names no stack of the copy's deletes
// the builder's. Fails closed: a teardown Notice did not read whole counts as deleting volumes, of any stack it knows.

/** The files compose loads when none is named, and the ones of them it merges over the others. */
const DEFAULT_FILE = /^(?:docker-)?compose(\.override)?\.ya?ml$/;
/**
 * `down` with a volumes flag (`-v`, `-tv`, `--volumes`), or with arguments a variable holds: the last one before the
 * flag, since a function may be called that too (`down() { docker compose down -v; }`).
 */
const VOLUMES_FLAG = String.raw`(?:(?<![\w-])(?:--volumes\b(?!=false)|-[a-z]*v[a-z]*\b)|\$[@*({\w])`;
const DOWN_WITH_VOLUMES = new RegExp(
  String.raw`\bdown\b(?:(?!\bdown\b)[^\n;&|]){0,400}?${VOLUMES_FLAG}`,
  'g',
);
const COMMAND_MAX_CHARS = 2000;
const COMPOSE = /\b(?:docker|podman)["',\s[-]{1,6}compose\b/;
/** Past this many different ones, a teardown is too odd to follow, and one of them counts as naming no stack. */
const MAX_DOWNS = 50;
const PROJECT_FLAG = /(?<![\w-])(?:-p|--project-name)/;
/** A script that builds its arguments in a list says both words somewhere. */
const LISTED_DOWN = /["']down["']/g;
const LISTED_VOLUMES = /["'](?:--volumes|-v)["']/;
const VOLUME_REMOVAL = /\bvolume["',\s]{1,20}(?:rm|remove)\b([^\n;&|\]]{0,400})/g;
const VOLUME_PRUNE = /\bvolume["',\s]{1,20}prune\b|\bprune\b[^\n;&|]{0,400}?--volumes\b/;

/** A command written over several lines, by a trailing backslash or as a list, read as one: no comments or redirections. */
const oneLine = (text: string): string =>
  text
    .replace(/(^|\s)#[ \t].*$/gm, '$1')
    .replace(/\\[ \t]*\n\s*/g, ' ')
    .replace(/,[ \t]*\n\s*/g, ', ')
    .replace(/\d?>&\d?|(?<![=-])\d?>{1,2}[ \t]*(?:[\w./-]+|"?\$\{?\w+\}?"?)/g, ' ');

/** Whether the words before a `down` name no stack for it: neither they nor what their variables and functions hold do. */
function namesNoStack(before: string, defined: ReturnType<typeof definitionsIn>): boolean {
  if (PROJECT_FLAG.test(before)) return false;
  if (COMPOSE.test(before)) return true;
  const held = defined(before);
  return held === null || (COMPOSE.test(held) && !PROJECT_FLAG.test(held));
}

/** The line of `text` that holds `index`. */
const lineAt = (text: string, index: number): string => {
  const end = text.indexOf('\n', index);
  return text.slice(text.lastIndexOf('\n', index) + 1, end === -1 ? undefined : end);
};

/**
 * What each command that takes volumes down says before its `down`, where it may name its stack and files. Where a
 * script says both words apart, each of its downs may take the volumes.
 */
function volumeDowns(text: string): string[] {
  const flagged = [...text.matchAll(DOWN_WITH_VOLUMES)];
  const downs =
    flagged.length > 0 || !LISTED_VOLUMES.test(text) ? flagged : [...text.matchAll(LISTED_DOWN)];
  const before = downs.map(
    (m) =>
      /[^\n;&|]*$/.exec(text.slice(Math.max(0, m.index - COMMAND_MAX_CHARS), m.index))?.[0] ?? '',
  );
  return [...new Set(before)];
}

/** What a `docker volume rm` names that is not the copy's own; null when each is. */
function foreignVolume(text: string): string | null {
  const originOf = originsIn(text);
  for (const m of text.matchAll(VOLUME_REMOVAL)) {
    const args = m[1] ?? '';
    const named = args.split(/[\s"',]+/).filter((word) => /^[^-].*\w|^\w/.test(word));
    // Handed over by a pipe or another command's answer: what picks the volumes is on the same line.
    const picked = named.length === 0 || /\$\(|`/.test(args);
    const foreign = (picked ? [lineAt(text, m.index)] : named).find(
      (expression) => originOf(expression) !== Origin.Copy,
    );
    if (foreign !== undefined) return picked ? 'volumes it picks itself' : foreign;
  }
  return null;
}

/** Why the teardown read as `torn` may delete the builder's data, as Prove's refusal says it; null when it can't. */
export function teardownRisk(
  torn: StartGuard,
  facts: Pick<RepoFacts, 'compose' | 'composeNames' | 'unreadCompose' | 'composeFileSet'>,
): string | null {
  const text = oneLine(torn.read);
  if (VOLUME_PRUNE.test(text))
    return "The copy's teardown prunes volumes, which may delete those your own stack keeps; have it remove only the copy's";
  const foreign = foreignVolume(text);
  if (foreign !== null)
    return `The copy's teardown may delete ${foreign}, which your own stack may use; have it remove only volumes named for the copy`;
  const downs = volumeDowns(text);
  if (!torn.unread && downs.length === 0) return null;
  const said = (what: string): string =>
    torn.unread
      ? `10db can't read all that the copy's teardown runs, and it may delete ${what}, which your own stack uses too; have it call its script by its path, and name the copy's stack and volumes for the copy`
      : `The copy's teardown may delete ${what}, which your own stack uses too; name the copy's stack and volumes for the copy, or keep volumes in its teardown`;

  // Where the teardown, or one command of it, says a word, whole; -1 when it doesn't.
  const saidAt = (name: string, words = torn.read): number =>
    words.search(new RegExp(`(?<![\\w.-])${name.replace(/[^\w-]/g, '\\$&')}(?![\\w.-])`));
  const fileSaidAt = (file: string, words?: string): number => saidAt(posix.basename(file), words);
  const isDefault = (file: string): boolean => DEFAULT_FILE.test(posix.basename(file));
  const loads = (file: string): boolean => {
    if (torn.unread || facts.composeFileSet || fileSaidAt(file) !== -1) return true;
    const folder = posix.dirname(file);
    return isDefault(file) && (folder === '.' || saidAt(posix.basename(folder)) !== -1);
  };
  // A later file names a volume again: the override compose merges itself, or one the teardown names after the first.
  const renames = (later: string, first: string): boolean => {
    if (torn.unread || posix.basename(later) === posix.basename(first)) return false;
    // A down that names the first file alone takes it as it stands, whatever another command loads beside it.
    if (downs.some((d) => fileSaidAt(first, d) !== -1 && fileSaidAt(later, d) === -1)) return false;
    if (fileSaidAt(later) !== -1) return fileSaidAt(later) > fileSaidAt(first);
    return (
      !facts.composeFileSet &&
      fileSaidAt(first) === -1 &&
      posix.dirname(later) === posix.dirname(first) &&
      isDefault(first) &&
      DEFAULT_FILE.exec(posix.basename(later))?.[1] !== undefined
    );
  };
  for (const { file, deletableVolumes } of facts.compose.filter((c) => loads(c.file))) {
    const shared = deletableVolumes.find(
      ({ key }) => !facts.compose.some((c) => c.copyVolumes.includes(key) && renames(c.file, file)),
    );
    if (shared !== undefined) return said(shared.name);
  }
  const unread = facts.unreadCompose.find(loads);
  if (unread !== undefined) return said(`the volumes ${unread} names`);

  const defined = definitionsIn(text);
  const bareDown =
    !torn.copyProject &&
    (downs.length > MAX_DOWNS || downs.some((before) => namesNoStack(before, defined)));
  const ownStack = torn.copyNamed && torn.names.length === 0 && !torn.unread && !bareDown;
  if (ownStack) return null;
  // A pin that is a script's variable says nothing to the builder where compose's own name is known.
  const written = torn.names.find((name) => /^(?:[\w.-]+$|["'][\w.-]+["'])/.test(name));
  const stack = written ?? facts.composeNames[0] ?? torn.names[0];
  if (stack === undefined) {
    // A down that names none is the copy folder's own; one that names another's may be the builder's.
    const namesOne =
      !torn.copyNamed && downs.some((d) => PROJECT_FLAG.test(`${d}\n${defined(d) ?? ''}`));
    return namesOne
      ? "10db can't tell which stack's volumes the copy's teardown deletes, and they may be your own's; name its stack from a variable 10db sets for the copy"
      : null;
  }
  return said(`the volumes of the stack ${stack.replace(/^["']+|["',)\]]+$/g, '')}`);
}
