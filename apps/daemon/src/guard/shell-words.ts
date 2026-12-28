import { basename } from 'node:path';
import { decodeAnsiC } from './ansi-c';
import { expandBraceWord } from './braces';
import { XARGS_VALUE_FLAGS } from './xargs-options';

export interface ShellSegment {
  /** The segment's text with quotes kept and comments and line continuations left out. */
  readonly raw: string;
  /** Words with quotes removed and escapes resolved. */
  readonly words: string[];
  /**
   * Parallel to `words`: the shell passes the word as exactly one word, whatever it expands to.
   * True for a word with no unquoted expansion, substitution or glob character, and none of
   * `$@`, `$*` or `${a[@]}` inside its quotes, so `"$pkg"` is one word and `$pkg` and `"$@"` are not.
   */
  readonly singleWords: boolean[];
  /**
   * Parallel to `words`: the shell fills in part of the word at run time, so its text is not what
   * the command passes. True for an unquoted `$`, backtick, glob character or leading `~`, a `$` or
   * backtick inside double quotes, and any substitution; false for a quoted literal such as `'a*'`.
   */
  readonly dynamicWords: boolean[];
  /**
   * Parallel to `words`: the word holds an unquoted `<` or `>` of its own, so it may be part of a
   * redirection. False when each one is quoted, escaped or inside a substitution, as in
   * `F=$(ls 2>/dev/null)`.
   */
  readonly angledWords: boolean[];
  /**
   * Parallel to `words`: the words an angled word spells before its first unquoted `<` or `>`, which
   * the shell passes although a redirection is joined to them: `git` in `git>x push`. Empty for a
   * word that is not angled, and where only a descriptor stands there (`2>x`, `&>x`). An angled
   * word's brace alternatives share one list, held by the first.
   */
  readonly beforeAngles: (readonly string[])[];
  /** The operator that ended the segment: `&&`, `||`, `;`, `|`, `&`, `(`, `)`, newline, or empty at the end. */
  readonly separator: string;
  /**
   * Scripts the shell runs for the segment, in the directory the segment runs in: the bodies of its
   * `$(…)`, backtick, `<(…)` and `>(…)` substitutions, and its here-documents.
   */
  readonly nested: readonly string[];
  /**
   * The bodies of the segment's here-documents. Each is judged as shell; a data reader only relaxes
   * how its braces and its `<` and `>` are read.
   */
  readonly hereDocuments: readonly string[];
  /**
   * Whether each here-document's delimiter was quoted, so the shell expands nothing in its body.
   * Parallel to `hereDocuments`.
   */
  readonly quotedHereDocuments: readonly boolean[];
  /**
   * The words are the ones the shell passes. False when an ANSI-C escape the scanner does not
   * decode keeps its `$'…'` text, or a clobber redirection hides the command.
   */
  readonly wordsCertain: boolean;
  /**
   * False when a brace in a word may open or close a zsh group. It is separate because a
   * here-document body that does not run as shell carries braces as data, not as group syntax.
   */
  readonly bracesCertain: boolean;
  /**
   * The segment's output may reach another command: it pipes onward, it holds a `>(…)` or `<(…)`
   * process substitution, or it sits in a group or subshell whose close the scanner read a pipe
   * after. A here-document it reads as data may then run as shell elsewhere.
   */
  readonly outputForwarded: boolean;
  /** The segment holds a `>(…)` or `<(…)`, which hands what it writes or reads to another command. */
  readonly processSubstitution: boolean;
}

/** A command split into the segments it runs. */
interface ShellParse {
  readonly segments: ShellSegment[];
  /**
   * Every parenthesis opens a subshell where a command starts, opens a substitution, or closes one
   * of those, and every quote, parenthesis and substitution is closed. Otherwise a `)` may not end
   * the subshell it seems to, and the order in which the segments run is not certain.
   */
  readonly certain: boolean;
}

interface Scan extends ShellParse {
  /** Where scanning stopped: past the `)` that closed a substitution, or the end of the command. */
  readonly end: number;
  /** The `)` that closes a substitution was found. */
  readonly closed: boolean;
}

interface HereDocument {
  readonly delimiter: string;
  /** `<<-`: tabs before the closing line are ignored. */
  readonly tabs: boolean;
  /** Whether the delimiter was quoted or escaped. */
  readonly quoted: boolean;
  /** The here-document bodies of the segment that reads it. */
  readonly into: string[];
  /** One flag per body in `into`: whether its delimiter was quoted. */
  readonly quotedInto: boolean[];
}

/** The delimiter of a here-document whose `<<` ends just before `at`, with quotes and escapes removed. */
function hereDocumentDelimiter(
  command: string,
  at: number,
): { delimiter: string; tabs: boolean; quoted: boolean } | null {
  let i = at;
  const tabs = command.charAt(i) === '-';
  if (tabs) i += 1;
  while (command.charAt(i) === ' ' || command.charAt(i) === '\t') i += 1;
  let delimiter = '';
  let quote: string | null = null;
  let quoted = false;
  for (; i < command.length; i += 1) {
    const ch = command.charAt(i);
    if (quote !== null) {
      if (ch === quote) quote = null;
      else delimiter += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      quoted = true;
    } else if (ch === '\\') {
      quoted = true;
      delimiter += command.charAt(i + 1);
      i += 1;
    } else if (/[\s;&|<>()]/.test(ch)) {
      break;
    } else {
      delimiter += ch;
    }
  }
  return delimiter === '' ? null : { delimiter, tabs, quoted };
}

/**
 * Moves the bodies of the here-documents a line opened, read from `at` (the start of the next
 * line), into the segments that read them, and returns where commands go on: after the last
 * closing line. A body with no closing line is left to be read as commands.
 */
function readHereDocuments(command: string, at: number, pending: readonly HereDocument[]): number {
  let resume = at;
  for (const doc of pending) {
    let line = resume;
    let closing = -1;
    for (;;) {
      const newline = command.indexOf('\n', line);
      const end = newline === -1 ? command.length : newline;
      const text = command.slice(line, end);
      if ((doc.tabs ? text.replace(/^\t+/, '') : text) === doc.delimiter) {
        closing = end;
        break;
      }
      if (newline === -1) break;
      line = newline + 1;
    }
    if (closing === -1) return resume;
    doc.into.push(command.slice(resume, line));
    doc.quotedInto.push(doc.quoted);
    resume = closing + 1;
  }
  return resume;
}

const SEPARATORS: ReadonlySet<string> = new Set([';', '|', '&']);

/**
 * The only expansions known to give exactly one word inside double quotes: `$name`, `${name}`, a
 * positional or special parameter, and `${#name}`. Anything else (`$@`, `${a[@]}`, zsh's `${=x}` or
 * `${(@)x}`, `${x:-…}`) may split or produce several words.
 */
const ONE_WORD_EXPANSION =
  /^\$(?:[A-Za-z_]\w*|\d|[#?$!-]|\{[A-Za-z_]\w*\}|\{\d+\}|\{#[A-Za-z_]\w*\})/;

/** Whether every expansion in a quoted word is one that gives exactly one word. */
function onlyOneWordExpansions(word: string): boolean {
  for (let i = 0; i < word.length; i += 1) {
    if (word.charAt(i) !== '$' && word.charAt(i) !== '`') continue;
    // A substitution gives one word inside quotes.
    if (word.charAt(i) === '`' || word.charAt(i + 1) === '(') continue;
    const match = ONE_WORD_EXPANSION.exec(word.slice(i));
    if (match === null) return false;
    // zsh reads `$a[@]` and `$a[(…)…]` as a subscript, which can give several words.
    if (/^\$(?:[A-Za-z_]\w*|\d)$/.test(match[0]) && word.charAt(i + match[0].length) === '[')
      return false;
    i += match[0].length - 1;
  }
  return true;
}

/** A character in unquoted text that makes the shell split or expand the word. */
const SPLITTING = /[$*?[]/;

/** Reserved words a command may follow and still run, in this shell (`time` is a wrapper). */
const BEFORE_COMMAND: ReadonlySet<string> = new Set([
  '!',
  'if',
  'then',
  'elif',
  'else',
  'do',
  'while',
  'until',
  'coproc',
]);
/** Words after which a lone `{` still opens a group: the reserved words above, and `time`. */
const GROUP_LEADERS: ReadonlySet<string> = new Set([...BEFORE_COMMAND, 'time']);

/**
 * Splits from `from` to the end of the command or, for a substitution, to the unquoted `)` that
 * closes it. Quotes, escapes, comments and here-documents are read as the shell reads them, so
 * a parenthesis or an operator inside one does not split.
 */
function scan(command: string, from: number, substitution: boolean): Scan {
  const segments: ShellSegment[] = [];
  const pending: HereDocument[] = [];
  let certain = true;
  let wordsCertain = true;
  let bracesCertain = true;
  // The segment holds a `>(…)` or `<(…)`, so what it reads or writes reaches another command.
  let processSubstitution = false;
  // The index of the first segment inside each open group or parenthesis, innermost last; the
  // length of `parenStarts` is how many parentheses are open.
  const groupStarts: number[] = [];
  const parenStarts: number[] = [];
  // Segment index ranges of the groups and subshells closed since the last separator: the next
  // separator the scanner reads decides whether their output is piped.
  let pendingCloses: [number, number][] = [];
  // Segment index ranges inside a group or subshell whose output is piped.
  const forwardedRanges: [number, number][] = [];
  let raw = '';
  let word = '';
  let inWord = false;
  let words: string[] = [];
  let singleWords: boolean[] = [];
  let dynamicWords: boolean[] = [];
  let wordDynamic = false;
  let angledWords: boolean[] = [];
  let beforeAngles: (readonly string[])[] = [];
  // Where in the current word its first unquoted `<` or `>` stands, or -1.
  let angleAt = -1;
  // An unquoted substitution is in the word, so its result is split into words.
  let split = false;
  let nested: string[] = [];
  let hereDocuments: string[] = [];
  let quotedHereDocuments: boolean[] = [];
  let quote: "'" | '"' | null = null;
  // The previous character, when it was neither quoted nor escaped.
  let lastPlain = '';
  // Whether the previous plain character was part of an output redirection operator (`>` or a
  // redirection `&`), so a `!` or `|` after it is a zsh clobber, not a word or a pipe.
  let lastRedirect = false;

  // Where in the current word an ANSI-C escape decoded to a newline.
  let decodedNewlines: number[] = [];
  // The word's characters, with every quoted, escaped or decoded one blanked to NUL, so only the
  // literal `{ } , ..` the shell reads as brace syntax remain.
  let wordMask = '';
  // Brace groups opened by a lone `{` in command position and not yet closed. A `}` ending a word
  // closes one, which hides where that word really ends.
  let openGroups = 0;
  const addWord = (text: string, literal: boolean): void => {
    word += text;
    wordMask += literal ? text : '\0'.repeat(text.length);
    inWord = true;
  };
  const markAngle = (): void => {
    if (angleAt === -1) angleAt = word.length;
  };
  // `mask` is the word's mask with its parameter expansions blanked, as brace expansion reads it. An
  // unquoted number that is all there is before the operator, or an `&` just before it, is part of
  // the redirection.
  const wordsBeforeAngle = (mask: string): string[] => {
    if (angleAt === -1) return [];
    const kept = mask.slice(0, angleAt).replace(/^\d+$|&$/, '');
    const text = word.slice(0, kept.length);
    const expanded = kept.includes('{') ? expandBraceWord(text, kept) : null;
    return (expanded ?? [text]).filter((w) => w !== '');
  };
  const flushWord = (): void => {
    // A decoded newline is only read the same way at the end of a word (`IFS=$'\n'`).
    if (decodedNewlines.some((at) => at < word.length - 1)) {
      certain = false;
      wordsCertain = false;
    }
    // zsh may read a brace in a word as a group boundary, where bash keeps it. The `${…}` parameter
    // expansions and the brace expansions (a `,` or `..` between the braces) are blanked first, as
    // the shell reads them as data, not a group. What remains is uncertain when it holds an
    // unmatched brace (a `{` that opens a group, or a `}` that closes one opened earlier), or a
    // balanced `{…}` in command position, which zsh runs as a one-word group (`{pwd}`).
    const parameters = wordMask.replace(/\$\{[^{}]*\}/g, (m) => '\0'.repeat(m.length));
    let braces = parameters;
    for (let prev = ''; braces !== prev;) {
      prev = braces;
      braces = braces.replace(/\{[^{}]*(?:,|\.\.)[^{}]*\}/, (m) => '\0'.repeat(m.length));
    }
    let pairs = braces.replace(/[^{}]/g, '');
    for (let prev = ''; pairs !== prev;) {
      prev = pairs;
      pairs = pairs.replace('{}', '');
    }
    const atCommand = words.every((w) => GROUP_LEADERS.has(w));
    const unmatchedClose = (pairs.match(/\}/g) ?? []).length;
    // A `}` that closes an open group, where the word's real end is hidden.
    const closesGroup = unmatchedClose > 0 && openGroups > 0;
    if (closesGroup) openGroups = Math.max(0, openGroups - unmatchedClose);
    if (pairs.includes('{') || (atCommand && braces.startsWith('{')) || closesGroup) {
      certain = false;
      bracesCertain = false;
    }
    // A quoted empty word (`''`) is still an argument: `git -C '' reset` takes it as the directory.
    if (word === '' && inWord) {
      words.push('');
      singleWords.push(true);
      dynamicWords.push(false);
      angledWords.push(false);
      beforeAngles.push([]);
    } else if (word !== '') {
      const beforeAngle = wordsBeforeAngle(parameters);
      // Brace expansion turns one word into several; each is judged on its own. Only an unquoted
      // brace opens an expansion, and a quoted or escaped brace, comma or dot inside one, or one in
      // a `${…}` parameter expansion, is literal text, as the shell reads it. Over the caps the
      // expansion is unread, and the word is uncertain.
      const expanded = parameters.includes('{') ? expandBraceWord(word, parameters) : [word];
      if (expanded === null) {
        certain = false;
        wordsCertain = false;
        words.push(word);
        singleWords.push(false);
        dynamicWords.push(wordDynamic);
        angledWords.push(angleAt !== -1);
        beforeAngles.push(beforeAngle);
      } else {
        // An empty alternative drops out: `{nice,}` leaves `nice`, so the next word is the command.
        const kept = expanded.filter((w) => w !== '');
        words.push(...kept);
        const one =
          !split &&
          !parameters.includes('{') &&
          !SPLITTING.test(wordMask.replaceAll('\0', '')) &&
          onlyOneWordExpansions(word);
        singleWords.push(...kept.map(() => one));
        // An unquoted brace expansion is text the command line did not spell out either.
        dynamicWords.push(...kept.map(() => wordDynamic || parameters.includes('{')));
        angledWords.push(...kept.map(() => angleAt !== -1));
        beforeAngles.push(...kept.map((_, at) => (at === 0 ? beforeAngle : [])));
      }
    }
    split = false;
    wordDynamic = false;
    angleAt = -1;
    word = '';
    wordMask = '';
    inWord = false;
    decodedNewlines = [];
  };
  const flush = (separator: string): void => {
    flushWord();
    const text = raw.trim();
    if (text !== '') {
      segments.push({
        raw: text,
        words,
        separator,
        singleWords,
        dynamicWords,
        angledWords,
        beforeAngles,
        nested,
        hereDocuments,
        quotedHereDocuments,
        wordsCertain,
        bracesCertain,
        outputForwarded: separator === '|' || processSubstitution,
        processSubstitution,
      });
    }
    // The separator the scanner reads after a group or subshell closed decides whether that
    // group's output is piped. Quotes and line continuations were already read, so `} \<newline>|`
    // is a pipe and `} '|'` is not. An empty separator is another close or the end.
    if (separator === '|') forwardedRanges.push(...pendingCloses);
    if (separator !== '') pendingCloses = [];
    raw = '';
    words = [];
    singleWords = [];
    dynamicWords = [];
    angledWords = [];
    beforeAngles = [];
    nested = [];
    hereDocuments = [];
    quotedHereDocuments = [];
    wordsCertain = true;
    bracesCertain = true;
    processSubstitution = false;
  };
  const closeRange = (start: number | undefined): void => {
    if (start !== undefined) pendingCloses.push([start, segments.length]);
  };
  const withForwarding = (): ShellSegment[] =>
    segments.map((segment, index) =>
      forwardedRanges.some(([start, end]) => start <= index && index < end)
        ? { ...segment, outputForwarded: true }
        : segment,
    );
  // Where a lone `{` or `}` opens or closes a group: no word yet, or only reserved words a command
  // may follow, or after `function name`.
  const commandPosition = (): boolean =>
    word === '' &&
    (words.every((w) => GROUP_LEADERS.has(w)) || (words.length === 2 && words[0] === 'function'));
  const append = (text: string): void => {
    raw += text;
    addWord(text, false);
  };
  // A substitution's body runs as commands; its text stays in the word. A process substitution
  // (`>(…)`, `<(…)`, where `at` is its parenthesis) forwards the segment's output or input.
  const substitute = (at: number, bodyStart: number): number => {
    if (command.charAt(at) === '(') processSubstitution = true;
    wordDynamic = true;
    if (quote === null) split = true;
    const inner = scan(command, bodyStart, true);
    if (!inner.closed) certain = false;
    nested.push(command.slice(bodyStart, inner.closed ? inner.end - 1 : inner.end));
    append(command.slice(at, inner.end));
    return inner.end - 1;
  };

  for (let i = from; i < command.length; i += 1) {
    const ch = command.charAt(i);
    const next = command.charAt(i + 1);
    const before = lastPlain;
    const afterRedirect: boolean = lastRedirect;
    lastPlain = '';
    lastRedirect = false;
    if (quote === "'") {
      raw += ch;
      if (ch === "'") quote = null;
      else addWord(ch, false);
      continue;
    }
    if (ch === '\\') {
      // A line continuation: the shell drops both characters.
      if (next === '\n') {
        i += 1;
        continue;
      }
      // Inside double quotes a backslash escapes only `$`, a backtick, `"` and itself.
      if (next === '' || (quote === '"' && !['$', '`', '"', '\\'].includes(next))) {
        append(ch);
        continue;
      }
      raw += ch + next;
      addWord(next, false);
      i += 1;
      continue;
    }
    if (ch === '$' && next === '(') {
      i = substitute(i, i + 2);
      continue;
    }
    if (ch === '`') {
      let j = i + 1;
      while (j < command.length && command.charAt(j) !== '`')
        j += command.charAt(j) === '\\' ? 2 : 1;
      if (j >= command.length) certain = false;
      const end = Math.min(j, command.length);
      wordDynamic = true;
      if (quote === null) split = true;
      nested.push(command.slice(i + 1, end).replace(/\\([`$\\])/g, '$1'));
      append(command.slice(i, end + 1));
      i = end;
      continue;
    }
    if (quote === '"') {
      raw += ch;
      if (ch === '"') quote = null;
      else {
        if (ch === '$') wordDynamic = true;
        addWord(ch, false);
      }
      continue;
    }
    if (ch === '$' && next === "'") {
      // ANSI-C quoting, decoded with bash's escape set. The raw text gets the decoded word in
      // single quotes, so rules that read the text see what the shell passes. A body that does not
      // decode exactly, or is never closed, keeps its `$'…'` text and leaves the words uncertain.
      let j = i + 2;
      while (j < command.length && command.charAt(j) !== "'")
        j += command.charAt(j) === '\\' && j + 1 < command.length ? 2 : 1;
      const end = Math.min(j, command.length);
      const text = command.slice(i, end + 1);
      const ansi = decodeAnsiC(command.slice(i + 2, end));
      if (!ansi.exact || j >= command.length) {
        certain = false;
        wordsCertain = false;
        raw += text;
        addWord(text, false);
      } else {
        // Permission rules match plain text only, so any real escape keeps them away.
        if (ansi.escapes) certain = false;
        decodedNewlines.push(...ansi.newlines.map((at) => word.length + at));
        raw += `'${ansi.text.replaceAll("'", "'\\''")}'`;
        addWord(ansi.text, false);
      }
      inWord = true;
      i = end;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      raw += ch;
      inWord = true;
      continue;
    }
    // A comment starts where a word could and runs to the end of the line.
    if (ch === '#' && !inWord) {
      const newline = command.indexOf('\n', i);
      i = (newline === -1 ? command.length : newline) - 1;
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      flush(ch + next);
      i += 1;
      continue;
    }
    // Inside `${…}`, `$[…]` or a substitution's word, `<<` is text or a shift, not a here-document.
    const hereDocument = !/[$`{[]/.test(word);
    if (
      hereDocument &&
      ch === '<' &&
      next === '<' &&
      command.charAt(i + 2) !== '<' &&
      before !== '<'
    ) {
      const doc = hereDocumentDelimiter(command, i + 2);
      if (doc) pending.push({ ...doc, into: hereDocuments, quotedInto: quotedHereDocuments });
      markAngle();
      append('<<');
      i += 1;
      continue;
    }
    // zsh's clobber operators (`>!`, `>>!`, `&>!`, `2>!`, `>|`, and the `&` forms `>&!`, `>>&|`,
    // `2>&|`): a `!` or `|` straight after an output redirection operator (a `>`, or a `&` that is
    // part of one) belongs to the redirection, not a word or a pipe. bash does not read it, so the
    // segment is uncertain, and the `|` must not split into a pipe.
    const clobber: boolean = (ch === '!' || ch === '|') && (before === '>' || afterRedirect);
    if (clobber) {
      certain = false;
      wordsCertain = false;
    }
    // A lone `&` backgrounds the command before it; `>&`, `<&` and `&>` are redirections, and a
    // clobber `|` is not a pipe.
    const redirection: boolean =
      (ch === '&' && (before === '>' || before === '<' || next === '>')) || (ch === '|' && clobber);
    if (SEPARATORS.has(ch) && !redirection) {
      flush(ch);
      continue;
    }
    if (ch === '\n') {
      flush('\n');
      if (pending.length > 0) {
        i = readHereDocuments(command, i + 1, pending) - 1;
        pending.length = 0;
      }
      continue;
    }
    if (ch === '(') {
      if (before === '<' || before === '>') {
        i = substitute(i, i + 1);
      } else {
        // A parenthesis where a command starts (after `do`, `then`, `&&` and the like) opens a
        // subshell. Anywhere else it is a function's `()`, an array or a case pattern.
        const startsCommand =
          raw.trim() === '' ||
          (word === '' && words.length > 0 && words.every((w) => BEFORE_COMMAND.has(w)));
        // `((` is arithmetic, where `<<` shifts instead of opening a here-document.
        if (!startsCommand || next === '(') certain = false;
        flush('(');
        parenStarts.push(segments.length);
      }
      continue;
    }
    if (ch === ')') {
      if (parenStarts.length > 0) {
        flush(')');
        closeRange(parenStarts.pop());
      } else if (substitution) {
        flush('');
        return { segments: withForwarding(), certain, end: i + 1, closed: true };
      } else {
        // A case pattern's `)`, or one with nothing to close.
        certain = false;
        flush(')');
      }
      continue;
    }
    // `{` and `}` only open or close a group when they stand alone as words where a command
    // starts. Anywhere else bash passes them as words, while zsh may still read a group there.
    if ((ch === '{' || ch === '}') && !inWord && /^[\s;]?$/.test(next)) {
      if (commandPosition()) {
        if (ch === '{') openGroups += 1;
        else openGroups = Math.max(0, openGroups - 1);
        flush('');
        if (ch === '{') groupStarts.push(segments.length);
        else closeRange(groupStarts.pop());
        continue;
      }
      // A lone brace out of command position is group syntax, relaxed for here-document data.
      certain = false;
      bracesCertain = false;
    }
    raw += ch;
    if (ch === ' ' || ch === '\t') {
      flushWord();
    } else {
      if ('$*?['.includes(ch) || (ch === '~' && word === '')) wordDynamic = true;
      if (ch === '<' || ch === '>') markAngle();
      addWord(ch, true);
      lastPlain = ch;
      // A `>`, or a `&` that is part of a redirection, is an output redirection operator, so a `!`
      // or `|` right after it is a clobber.
      lastRedirect = ch === '>' || (ch === '&' && redirection);
    }
  }
  flush('');
  if (parenStarts.length > 0 || quote !== null) certain = false;
  return { segments: withForwarding(), certain, end: command.length, closed: false };
}

/** The segments a command runs, in order, each with the scripts nested in it. */
export function parseShell(command: string): ShellParse {
  const { segments, certain } = scan(command, 0, false);
  return { segments, certain };
}

/**
 * Splits a shell command at unquoted `&&`, `||`, `;`, `|`, `&`, newlines, parentheses and standalone
 * braces. The scripts nested in a segment (substitution bodies and here-documents) are split too and
 * appended as their own segments, because they run as commands.
 */
export function splitCommand(command: string): ShellSegment[] {
  const { segments } = parseShell(command);
  return [...segments, ...segments.flatMap((s) => s.nested.flatMap((body) => splitCommand(body)))];
}

/** Reserved words of loops and functions, whose commands run later, again or not at all. */
const OUT_OF_ORDER: ReadonlySet<string> = new Set([
  'for',
  'while',
  'until',
  'select',
  'repeat',
  'foreach',
  'function',
  'do',
  'done',
  'coproc',
]);

/** A `<` or `>`, which may be part of a redirection the guard does not read, such as `{fd}>x`. */
const ANGLE = /[<>]/;
/** A redirection word: an optional descriptor (`2`, `&`), the operator, and its target if attached. */
const REDIRECTION_WORD = /^(?:\d+|&)?(?:<<<|<<-?|<>|<&|>>|>\||>&|<|>)/;

/**
 * How many words a redirection at `at` takes: none when the word is not one, one when its target is
 * attached (`2>/dev/null`), two when the target is the next word (`> out`).
 */
export function redirectionSpan(words: readonly string[], at: number): number {
  const word = words[at] ?? '';
  const operator = REDIRECTION_WORD.exec(word);
  if (!operator) return 0;
  return operator[0] === word ? 2 : 1;
}

/**
 * The words with every redirection and its target dropped, so `pnpm 2>/dev/null add x` reads as
 * `pnpm add x`: the shell removes a redirection before it runs the command, wherever it stands.
 */
export function withoutRedirections(words: readonly string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < words.length;) {
    const span = redirectionSpan(words, i);
    if (span > 0) i += span;
    else kept.push(words[i++] ?? '');
  }
  return kept;
}

/** The `NAME=` a leading assignment starts with. */
const ASSIGNED_NAME = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * The words of a segment from its command on, past the reserved words and the redirections before
 * it (`2>/dev/null rm` runs `rm`): whether it belongs to a loop or a function.
 */
export function leadingWords({ words, angledWords }: Pick<ShellSegment, 'words' | 'angledWords'>): {
  /**
   * As many words as the segment has from there on. A leading assignment whose value holds a `<` or
   * `>` that is not the shell's (`F=$(ls 2>/dev/null)`) reads as `F=`: the value names no command.
   */
  readonly command: string[];
  readonly outOfOrder: boolean;
  /** A word before the command holds a `<` or `>` that is not a redirection the guard reads. */
  readonly hiddenByRedirection: boolean;
} {
  let outOfOrder = false;
  let hiddenByRedirection = false;
  let i = 0;
  while (i < words.length) {
    const word = words[i] ?? '';
    const redirection = redirectionSpan(words, i);
    if (redirection > 0) {
      i += redirection;
      continue;
    }
    if (ANGLE.test(word) && (angledWords[i] === true || !ASSIGNED_NAME.test(word)))
      hiddenByRedirection = true;
    if (OUT_OF_ORDER.has(word)) outOfOrder = true;
    if (!BEFORE_COMMAND.has(word)) break;
    i += 1;
  }
  const command = words.slice(i);
  // Only the assignments before the first other word. Behind a wrapper such as `env` a substitution
  // is an argument, which may expand to nothing and leave the next word as the command.
  for (let at = 0; at < command.length;) {
    const redirection = redirectionSpan(command, at);
    if (redirection > 0) {
      at += redirection;
      continue;
    }
    const word = command[at] ?? '';
    const [name] = ASSIGNED_NAME.exec(word) ?? [];
    if (name === undefined) break;
    if (ANGLE.test(word) && angledWords[i + at] !== true) command[at] = name;
    at += 1;
  }
  return { command, outOfOrder, hiddenByRedirection };
}

interface Wrapper {
  /** Flags that take the next word as their value. */
  readonly valueFlags: ReadonlySet<string>;
  /** Positional words before the wrapped command, such as `timeout`'s duration. */
  readonly positionals: number;
}
const wrapper = (valueFlags: readonly string[] = [], positionals = 0): Wrapper => ({
  valueFlags: new Set(valueFlags),
  positionals,
});

/** Wrappers that run the rest of the line. */
const WRAPPERS: ReadonlyMap<string, Wrapper> = new Map([
  ['env', wrapper(['-u', '-C', '-S', '-P', '--unset', '--chdir', '--split-string'])],
  ['command', wrapper()],
  ['nohup', wrapper()],
  ['time', wrapper(['-f', '-o', '--format', '--output'])],
  ['exec', wrapper(['-a'])],
  ['xargs', wrapper(XARGS_VALUE_FLAGS)],
]);

/**
 * Further wrappers that run the rest of the line. The guard looks through them to judge the command
 * they run; a permission prefix keeps them as the command, so they are separate.
 */
const RUNNER_WRAPPERS: ReadonlyMap<string, Wrapper> = new Map([
  ['nice', wrapper(['-n', '--adjustment'])],
  ['timeout', wrapper(['-s', '-k', '--signal', '--kill-after'], 1)],
  ['caffeinate', wrapper(['-t', '-w'])],
  ['stdbuf', wrapper(['-i', '-o', '-e'])],
  ['builtin', wrapper()],
  // `arch -arm64 [-e VAR=value] [-d VAR] program`, and macOS `script [-aeFkqr] [-t time] file program`.
  ['arch', wrapper(['-e', '-d', '-arch'])],
  ['script', wrapper(['-t'], 1)],
]);

/** arch's own flags; any other flag before the program may change which program runs. */
const ARCH_FLAGS: ReadonlySet<string> = new Set([
  '-32',
  '-64',
  '-arm64',
  '-arm64e',
  '-x86_64',
  '-x86_64h',
  '-i386',
  '-ppc',
  '-ppc64',
  '-c',
  '-d',
  '-e',
  '-arch',
  '-h',
]);

/** Package managers `corepack` runs by name: `corepack pnpm add x` runs `pnpm add x`. */
const COREPACK_PROGRAMS: ReadonlySet<string> = new Set([
  'pnpm',
  'pnpx',
  'yarn',
  'yarnpkg',
  'npm',
  'npx',
]);

/**
 * Where the command `mise exec` (or `mise x`) runs starts, after its tools and options and the
 * `--` that ends them; -1 when the words are not that form, or a `-c` string is the command.
 */
function miseCommandAt(words: readonly string[], at: number): number {
  const subcommand = words[at + 1];
  if (subcommand !== 'x' && subcommand !== 'exec') return -1;
  const separator = words.indexOf('--', at + 2);
  if (separator === -1) return -1;
  const own = words.slice(at + 2, separator);
  return own.some((w) => w === '-c' || w.startsWith('--command')) ? -1 : separator + 1;
}

/** A command's name as the shell would run it: `/usr/bin/git` and `\git` are both `git`. */
export function commandName(word: string): string {
  return basename(word.replace(/^\\+/, ''));
}

/**
 * How many words a wrapper's flag takes. A short-flag cluster reads as getopt reads it: its first
 * letter that takes a value takes the rest of the word, or the next word when it is the last letter,
 * so `env -iP /tmp/x git` runs `git`.
 */
function flagSpan(flag: string, valueFlags: ReadonlySet<string>): number {
  if (valueFlags.has(flag)) return 2;
  if (flag.startsWith('--')) return 1;
  for (let i = 1; i < flag.length; i += 1) {
    if (valueFlags.has(`-${flag.charAt(i)}`)) return i === flag.length - 1 ? 2 : 1;
  }
  return 1;
}

interface Prefixes {
  /** Where the command starts. */
  readonly at: number;
  /** The flags each wrapper was given, by the wrapper's name. */
  readonly flags: readonly {
    readonly wrapper: string;
    readonly flag: string;
    /** The next word when the flag takes it as its value. */
    readonly value: string | null;
  }[];
  /**
   * With `skipRedirections`: a redirection follows a wrapper, where it may stand for a flag's
   * value, or a word holds a `<` or `>` that is not a redirection the guard reads.
   */
  readonly hidden: boolean;
  /** `corepack` ran the command, so its name may carry an `@version`. */
  readonly corepack?: boolean;
}

/**
 * Walks the leading `VAR=value` assignments and pass-through wrappers with their flags. With
 * `skipRedirections`, redirections before the first wrapper are skipped (`X=1 >x rm` runs `rm`),
 * and any other `<` or `>` up to the command marks the walk `hidden`: after a wrapper a redirection
 * may sit where a flag's value goes (`env -u >x FOO rm`), and `{fd}>x` is not read at all.
 */
function prefixes(
  words: readonly string[],
  lookThroughRunners: boolean,
  skipRedirections = false,
): Prefixes {
  const flags: { wrapper: string; flag: string; value: string | null }[] = [];
  const angled = (from: number, to: number): boolean =>
    skipRedirections && words.slice(from, to).some((w) => ANGLE.test(w));
  let wrappers = 0;
  let corepack = false;
  let i = 0;
  while (i < words.length) {
    const w = words[i] ?? '';
    const name = commandName(w);
    const wrapped =
      WRAPPERS.get(name) ?? (lookThroughRunners ? RUNNER_WRAPPERS.get(name) : undefined);
    const redirection = skipRedirections ? redirectionSpan(words, i) : 0;
    if (redirection > 0 && wrappers === 0) {
      i += redirection;
    } else if (angled(i, i + 1)) {
      return { at: i, flags, hidden: true };
    } else if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) {
      i += 1;
    } else if (lookThroughRunners && name === 'mise' && miseCommandAt(words, i) !== -1) {
      const start = miseCommandAt(words, i);
      if (angled(i, start)) return { at: i, flags, hidden: true };
      wrappers += 1;
      i = start;
    } else if (
      lookThroughRunners &&
      name === 'corepack' &&
      COREPACK_PROGRAMS.has(commandName(words[i + 1] ?? '').replace(/@.*$/, ''))
    ) {
      wrappers += 1;
      corepack = true;
      i += 1;
    } else if (wrapped) {
      wrappers += 1;
      i += 1;
      while (i < words.length && (words[i] ?? '').startsWith('-')) {
        const flag = words[i] ?? '';
        if (name === 'arch' && !ARCH_FLAGS.has(flag)) return { at: i, flags, hidden: true };
        // arch's flags are whole words: `-arm64e` is not `-arm64` and `-e`.
        const span =
          name === 'arch'
            ? wrapped.valueFlags.has(flag)
              ? 2
              : 1
            : flagSpan(flag, wrapped.valueFlags);
        if (angled(i, i + span)) return { at: i, flags, hidden: true };
        flags.push({ wrapper: name, flag, value: span === 2 ? (words[i + 1] ?? null) : null });
        i += span;
      }
      if (angled(i, i + wrapped.positionals + 1)) return { at: i, flags, hidden: true };
      i += wrapped.positionals;
    } else {
      break;
    }
  }
  return { at: i, flags, hidden: false, corepack };
}

/**
 * The wrappers named `name` that run a command, how many there are and the flags each was given
 * with their values. Looks through the same prefixes `stripCommandPrefixes` does.
 */
export function wrapperUse(
  words: readonly string[],
  name: string,
): { readonly count: number; readonly flags: readonly { flag: string; value: string | null }[] } {
  const found = prefixes(words, true, true);
  const count = words
    .slice(0, found.at)
    .filter((word) => commandName(word) === name && WRAPPERS.has(name)).length;
  return {
    count,
    flags: found.flags.filter((f) => f.wrapper === name),
  };
}

/**
 * Whether a redirection among a command's prefix words, or one the guard does not read, may hide
 * which command runs (see `prefixes`).
 */
export function redirectionHidesCommand(words: readonly string[]): boolean {
  return prefixes(words, true, true).hidden;
}

/**
 * Drops leading `VAR=value` assignments and pass-through wrappers such as `env`, `nohup` and
 * `xargs` together with their flags, and names the command it finds by its basename. With
 * `keepCommandPath` the command keeps the path it was written with: `/tmp/x/git` runs another
 * program than `git`. With `skipRedirections` the redirections among them are dropped too, so the
 * guard judges the command they would hide.
 */
export function stripCommandPrefixes(
  words: readonly string[],
  options: {
    readonly lookThroughRunners?: boolean;
    readonly keepCommandPath?: boolean;
    readonly skipRedirections?: boolean;
  } = {},
): string[] {
  const found = prefixes(
    words,
    options.lookThroughRunners === true,
    options.skipRedirections === true,
  );
  const rest = words.slice(found.at);
  // `corepack pnpm@9 add x` runs pnpm.
  if (found.corepack === true && rest[0] !== undefined) rest[0] = rest[0].replace(/@.*$/, '');
  const head = rest[0];
  if (head === undefined || options.keepCommandPath === true) return rest;
  return [commandName(head), ...rest.slice(1)];
}

/** env's flags that take a value, so a letter after one in a cluster is part of that value. */
const ENV_VALUE_LETTERS: ReadonlySet<string> = new Set(['u', 'C', 'P']);
/** GNU env's long options, spelled in full. */
const ENV_LONG_OPTIONS: ReadonlySet<string> = new Set([
  '--ignore-environment',
  '--null',
  '--unset',
  '--chdir',
  '--split-string',
  '--block-signal',
  '--default-signal',
  '--ignore-signal',
  '--list-signal-handling',
  '--debug',
  '--help',
  '--version',
]);

/**
 * Whether an env word is a long option not spelled in full. GNU env takes any unique abbreviation,
 * so in `env --uns X git status` X is a value, not the program; 10db reads none of them. `--` only
 * ends the options.
 */
function isUnknownEnvLongFlag(flag: string): boolean {
  if (!flag.startsWith('--') || flag === '--') return false;
  return !ENV_LONG_OPTIONS.has(flag.split('=')[0] ?? flag);
}

/** Whether env's flag is its split string: `-S`, attached or in a cluster such as `-iS`, or `--split-string`. */
function isSplitString(flag: string): boolean {
  if (flag.startsWith('--')) return (flag.split('=')[0] ?? flag) === '--split-string';
  for (const letter of flag.slice(1)) {
    if (letter === 'S') return true;
    if (ENV_VALUE_LETTERS.has(letter)) return false;
  }
  return false;
}

/**
 * Whether env hides the command it runs: a split string, which env splits into a command of its own,
 * or a long option not spelled in full, after which the guard can't tell a value from the program.
 */
export function hidesEnvCommand(words: readonly string[]): boolean {
  return prefixes(words, true, true).flags.some(
    (f) => f.wrapper === 'env' && (isSplitString(f.flag) || isUnknownEnvLongFlag(f.flag)),
  );
}

const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const FIND_EXEC_END = new Set([';', '\\;', '\\', '+']);

/** The commands a `find` runs through `-exec` and its kin, each without its `;` or `+` terminator. */
export function findExecCommands(words: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < words.length; i += 1) {
    if (!FIND_EXEC.has(words[i] ?? '')) continue;
    const command: string[] = [];
    for (i += 1; i < words.length && !FIND_EXEC_END.has(words[i] ?? ''); i += 1)
      command.push(words[i] ?? '');
    out.push(command);
  }
  return out;
}
