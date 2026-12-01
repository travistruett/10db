import { parseShell, redirectionSpan } from '../guard';
import { linkRefusal, refusedRead } from './read-paths';

// A Codex run reads files through a shell, by name only: one simple command from a fixed list, each with a fixed
// list of flags, over relative paths. A denylist of shell arguments cannot be made safe (a flag, a glob or a
// `rev:path` argument can always reach one more way), so anything not on the list is refused.

const INTEGER = /^[0-9]{1,6}$/;

/** What a command's flags may be; a flag is judged whole, and `-n` takes the next word as its integer. */
interface Command {
  /** Returns the number of words the flag takes (itself included), or null when it is not allowed. */
  flag(words: readonly string[], at: number): number | null;
}

const NONE: Command = { flag: () => null };

/** `-n 20` or `-n20`. */
const LINES: Command = {
  flag(words, at) {
    const word = words[at] ?? '';
    if (word === '-n') return INTEGER.test(words[at + 1] ?? '') ? 2 : null;
    return /^-n[0-9]{1,6}$/.test(word) ? 1 : null;
  },
};

const letters =
  (allowed: string): Command['flag'] =>
  (words, at) => {
    const word = words[at] ?? '';
    return new RegExp(`^-[${allowed}]+$`).test(word) ? 1 : null;
  };

const COMMANDS: Readonly<Record<string, Command>> = {
  cat: NONE,
  head: LINES,
  tail: LINES,
  ls: { flag: letters('la1') },
  wc: { flag: (words, at) => (['-l', '-w', '-c'].includes(words[at] ?? '') ? 1 : null) },
};

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** Glob, extglob, brace and home characters: the shell would fill them in, so no word may hold one. */
const EXPANDING = /[*?[\]{}()@+!~$`]/;

/** Why a shell command may not run in a Radar run, or null when it may. */
export function refusedShell(command: string, checkout: string): string | null {
  const parsed = parseShell(command);
  if (!parsed.certain) return 'the command could not be read with certainty';
  const [segment, ...more] = parsed.segments.filter((s) => s.words.length > 0);
  if (segment === undefined) return 'there is no command';
  if (more.length > 0 || parsed.segments.some((s) => s.separator !== '' && s.separator !== '\n'))
    return 'one simple command per call: no pipes, chains or lists';
  if (segment.nested.length > 0 || segment.hereDocuments.length > 0 || !segment.wordsCertain)
    return 'substitutions and here-documents are not allowed';
  const { words } = segment;
  if (words.some((word, at) => redirectionSpan(words, at) > 0 || /[<>]/.test(word)))
    return 'redirections are not allowed';
  const name = words[0] ?? '';
  if (ASSIGNMENT.test(name)) return 'environment assignments are not allowed';
  const spec = COMMANDS[name];
  if (spec === undefined || !Object.hasOwn(COMMANDS, name))
    return `${name} is not allowed: read files with cat, head, tail, ls or wc`;
  let at = 1;
  while (at < words.length) {
    const word = words[at] ?? '';
    if (EXPANDING.test(word) || segment.dynamicWords[at] === true)
      return `${word} holds a character the shell expands, which is not allowed`;
    if (word.startsWith('-')) {
      const took = spec.flag(words, at);
      if (took === null) return `${name} may not take the flag ${word}`;
      at += took;
      continue;
    }
    const refused = refusedRead(word);
    if (refused !== null) return `${word}: ${refused}`;
    const link = linkRefusal(word, checkout);
    if (link !== null) return link;
    at += 1;
  }
  return null;
}
