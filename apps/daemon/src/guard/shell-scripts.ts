import { redirectionSpan } from './shell-words';

/** Programs that read a script from `-c` or from standard input. */
export const SHELLS: ReadonlySet<string> = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'csh',
  'tcsh',
  'fish',
]);

/** A cluster of one-letter options with `c` among them; zsh has digits for options too. Linear in the word. */
export const SHELL_C_FLAG = /^-(?=[^c]*c)[a-zA-Z0-9]+$/;

/** A here-string word: `<<<`, optionally on a file descriptor, with or without its text attached. */
const HERE_STRING = /^\d*<<<(.*)$/s;

/** Whether a word is a here-string, with or without its text attached. */
export const isHereString = (word: string): boolean => HERE_STRING.test(word);

/** Shell options whose value may be the next word (`-o pipefail`, `+O extglob`), alone or ending a cluster. */
const OPTION_WITH_VALUE = /^[-+][a-zA-Z0-9]*[oO]$/;

/**
 * The words a shell may run after its `-c` flag: the first operand once the options between are skipped
 * (`bash -c -e 'cmd'`, `sh -c -- 'cmd'`), and before it each word an `o` or `O` may take as its value. Shells
 * differ on those: bash's `-cO` takes one (`bash -ceuo pipefail 'cmd'`), and zsh's `-cO` and `-coerrexit`
 * take none, so a word that is a value to one shell is the script to another and both are judged.
 */
function commandStrings(words: readonly string[], flagAt: number): string[] {
  const found: string[] = [];
  let values = (words[flagAt] ?? '').match(/[oO]/g)?.length ?? 0;
  for (let at = flagAt + 1; at < words.length; at += 1) {
    const word = words[at] ?? '';
    const span = redirectionSpan(words, at);
    if (span > 0) {
      at += span - 1;
    } else if (word === '--' || word === '-') {
      return [...found, ...words.slice(at + 1, at + 2)];
    } else if (OPTION_WITH_VALUE.test(word)) {
      values += 1;
    } else if (!/^[-+]./.test(word)) {
      found.push(word);
      if (values === 0) return found;
      values -= 1;
    }
  }
  return found;
}

/** The scripts a shell's words may hand it: its `-c` command string and every `<<<` here-string. */
export function shellScripts(words: readonly string[]): string[] {
  const flag = words.findIndex((w) => SHELL_C_FLAG.test(w));
  const scripts = flag === -1 ? [] : commandStrings(words, flag);
  words.forEach((word, at) => {
    const here = HERE_STRING.exec(word);
    if (here === null) return;
    const text = here[1] ?? '';
    const next = words[at + 1];
    if (text !== '') scripts.push(text);
    else if (next !== undefined) scripts.push(next);
  });
  return scripts;
}
