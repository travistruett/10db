const BLANKS = new Set([' ', '\t']);
const COMMANDS = new Set(['p', '=']);

/**
 * The end of a `/REGEX/` address starting at `start` (its opening `/`), or -1 when it never
 * closes. A `\` escapes the next character and the first unescaped `/` closes it.
 *
 * A sed that reads bracket expressions (`[/]`) can only read a regex as longer than this does, and
 * then ends it at one of this scan's closing slashes: outside these regexes the script holds no `[`
 * or `]`, so the bracket that carries it past a slash must close inside a later regex, whose closing
 * slash ends both readings. It therefore sees no command letter this scan does not.
 */
function regexEnd(script: string, start: number): number {
  for (let i = start + 1; i < script.length; i += 1) {
    const c = script.charAt(i);
    if (c === '\\') i += 1;
    else if (c === '/') return i + 1;
  }
  return -1;
}

/** The end of an address (digits, `$` or `/REGEX/`) at `i`, or -1 when none starts there. */
function addressEnd(script: string, i: number): number {
  const c = script.charAt(i);
  if (c === '$') return i + 1;
  if (c === '/') return regexEnd(script, i);
  let at = i;
  while (/[0-9]/.test(script.charAt(at))) at += 1;
  return at > i ? at : -1;
}

/**
 * Whether a sed script only prints: commands split by `;` (blanks around them allowed), each an
 * optional address or `ADDR,ADDR` and then `p` or `=`. Anything else (`!`, `{}`, `s`, `y`, `w`,
 * `W`, `e`, `r`, `R`, a regex flag, `first~step`, `+N`, a newline) is refused.
 */
function scriptOnlyPrints(script: string): boolean {
  // A newline ends a command, even inside what reads as a regex here.
  if (/[\n\r]/.test(script)) return false;
  let commands = 0;
  let i = 0;
  const skipBlanks = (): void => {
    while (BLANKS.has(script.charAt(i))) i += 1;
  };
  while (i < script.length) {
    skipBlanks();
    if (script.charAt(i) === ';') {
      i += 1;
      continue;
    }
    if (i >= script.length) break;
    if (!COMMANDS.has(script.charAt(i))) {
      i = addressEnd(script, i);
      if (i === -1) return false;
      if (script.charAt(i) === ',') {
        i = addressEnd(script, i + 1);
        if (i === -1) return false;
      }
    }
    if (!COMMANDS.has(script.charAt(i))) return false;
    commands += 1;
    i += 1;
    skipBlanks();
    if (i < script.length && script.charAt(i) !== ';') return false;
  }
  return commands > 0;
}

/**
 * Whether a sed call (its words after `sed`) only prints lines or line numbers: exactly
 * `-n SCRIPT [FILE...]`, with the script `scriptOnlyPrints` accepts. No later word may start with
 * `-`: GNU getopt permutes, so `sed -n 1p a -i` would edit `a` in place. No file reads stdin.
 */
export function sedOnlyPrints(args: readonly string[]): boolean {
  const [flag, script, ...files] = args;
  if (flag !== '-n' || script === undefined) return false;
  if (files.some((file) => file.startsWith('-'))) return false;
  return scriptOnlyPrints(script);
}

/**
 * The words of a read-only command that may name a file. A print-only sed's script is not a path
 * (`/^export/p` would be judged as one), so only the words after it are.
 */
export function fileWordsOf(cmd: string, args: readonly string[]): readonly string[] {
  return cmd === 'sed' ? args.slice(2) : args;
}
