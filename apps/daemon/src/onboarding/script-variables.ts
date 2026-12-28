// Where a script's variables get their text, read without running it: enough to tell a name built for a copy from
// one written out. It knows shell, Python, Ruby and JavaScript assignments, and says so when it can't tell.

export const Origin = {
  /** A TENDB_ variable, however many assignments away. */
  Copy: 'copy',
  /** Written out in the script. */
  Written: 'written',
  /** Neither was seen: the command's own arguments, another program's answer. */
  Unseen: 'unseen',
} as const;
export type Origin = (typeof Origin)[keyof typeof Origin];

/** Past this many names a script is too odd to follow, and every further one counts as written out. */
const MAX_VARIABLES = 200;
/** Past this many functions with a parameter of one name, that name counts as written out. */
const MAX_FUNCTIONS = 50;
/** A Python type between a name and its `=`; a comma outside its brackets starts the next parameter. */
const ANNOTATION = String.raw`(?::(?:[^=,[\n]|\[[^\]\n]{0,60}\]){1,60})?`;
const VALUE_MAX_CHARS = 400;
/** A quoted text with nothing interpolated, or a name. */
const PARTS = /(["'])([^"'`{$\n]*)\1|[A-Za-z_]\w*/g;
/** A text no variable is read from: single quotes, or double ones with nothing interpolated. */
const QUOTED = /'[^'\n]*'|"[^"`{$\n]*"/g;
const FALLBACK = /\$\{\w+:?-[^$}]+\}/;

/** The text that starts at `start`: to the end of its statement, argument or, for a shell's `A=b`, its word. */
function valueAt(text: string, start: number, spaced: boolean): string {
  let depth = 0;
  let quote = '';
  let at = start;
  for (; at < text.length && at - start < VALUE_MAX_CHARS; at += 1) {
    const ch = text.charAt(at);
    if (quote !== '') {
      if (ch === quote) quote = '';
      continue;
    }
    const blank = /\s/.test(ch);
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if ('([{'.includes(ch)) depth += 1;
    else if (')]}'.includes(ch)) {
      if (depth === 0) break;
      depth -= 1;
    } else if (blank && /^(?:#|\/\/)/.test(text.slice(at + 1, at + 3))) break;
    else if (depth === 0 && (ch === '\n' || ch === ';' || ch === ',' || (blank && !spaced))) break;
  }
  return text.slice(start, at);
}

/** A Python or JavaScript function's name and its parameters. */
const FUNCTIONS =
  /\b(?:def|function)[ \t]+(\w+)[ \t]*\(([^)]{0,400})\)|\b(?:const|let|var)[ \t]+(\w+)[ \t]*=[ \t]*(?:async[ \t]*)?\(([^)]{0,400})\)[ \t]*=>/g;

/** The functions of `script` with a parameter `name`, and its place in each. */
function takersOf(script: string, name: string): Map<string, number> {
  const places = new Map<string, number>();
  for (const m of script.matchAll(FUNCTIONS)) {
    const parameters = (m[2] ?? m[4] ?? '').split(',').map((p) => /\w+/.exec(p)?.[0] ?? '');
    const place = parameters.filter((p) => p !== 'self' && p !== 'cls').indexOf(name);
    if (place !== -1) places.set(m[1] ?? m[3] ?? '', place);
  }
  return places;
}

/** What the calls of `takers` hand over at that place. */
function handedTo(script: string, takers: ReadonlyMap<string, number>): Set<string> {
  const handed = new Set<string>();
  for (const [called, place] of takers) {
    const calls = new RegExp(`(?<!\\b(?:def|function)[ \\t]{1,4})\\b${called}[ \\t]*\\(`, 'g');
    for (const call of script.matchAll(calls)) {
      const value = argumentAt(script, call.index + call[0].length, place);
      if (value !== '') handed.add(value);
    }
  }
  return handed;
}

/** The function whose call or signature holds `at` in its brackets; null when no such brackets do. */
function callAround(script: string, at: number): string | null {
  let depth = 0;
  for (let i = at; i >= 0 && at - i < VALUE_MAX_CHARS; i -= 1) {
    const ch = script.charAt(i);
    if (')]}'.includes(ch)) depth += 1;
    else if ('([{'.includes(ch)) {
      if (depth === 0)
        return /(\w+)[ \t]*$/.exec(script.slice(Math.max(0, i - 80), i))?.[1] ?? null;
      depth -= 1;
    }
  }
  return null;
}

/** The argument at `place` of the list that starts at `start`; empty when the call hands over fewer. */
function argumentAt(script: string, start: number, place: number): string {
  let at = start;
  for (let passed = 0; ; passed += 1) {
    while (/\s/.test(script.charAt(at))) at += 1;
    const value = valueAt(script, at, true);
    // From the first one passed by its name on, none is told by its place.
    if (/^\w+[ \t]*=(?![=>])/.test(value)) return '';
    if (passed === place) return value.trim();
    at += value.length;
    if (script.charAt(at) !== ',') return '';
    at += 1;
  }
}

/** The bodies of the functions called `name`. */
function bodiesOf(script: string, name: string): string[] {
  const defined = new RegExp(
    `^([ \\t]*)(?:(?:export |async )*(?:def|function)[ \\t]+${name}\\b|${name}[ \\t]*\\(\\)[ \\t]*\\{)`,
    'gm',
  );
  return [...script.matchAll(defined)].map((m) => {
    const from = m.index + m[0].length;
    // To the next line no deeper than the definition's own; a signature's closing bracket is not one.
    const deeper = `\\n(?!${m[1] ?? ''}[ \\t]|[ \\t]*(?:\\n|\\)))`;
    const rest = script.slice(from);
    const end = rest.search(new RegExp(deeper));
    return end === -1 ? rest : rest.slice(0, end);
  });
}

/** What the functions called `name` answer: each `return`, and what a shell's function prints. */
const answersOf = (script: string, name: string): string[] =>
  bodiesOf(script, name).flatMap((body) =>
    [...body.matchAll(/(?:^|[\s;{])(?:return|echo|printf)[ \t]+/g)].map((r) =>
      valueAt(body, r.index + r[0].length, true),
    ),
  );

/**
 * Reads `script` and answers what the names in an expression stand for, and the names in that in turn: the values
 * they are set to or added to, and the bodies of the functions among them. A name is looked up once; null once there
 * are more than it follows.
 */
export function definitionsIn(script: string): (expression: string) => string | null {
  const known = new Map<string, readonly string[]>();
  const definitionsOf = (name: string): readonly string[] | null => {
    const found = known.get(name);
    if (found !== undefined) return found;
    if (known.size >= MAX_VARIABLES) return null;
    const set = new RegExp(
      `(?:^|[\\s;(,.])${name}${ANNOTATION}(?:([ \\t]*)(?::|\\+)?=(?![=~])[ \\t]*|\\.(?:append|extend|push|insert)\\()`,
      'gm',
    );
    const values = [...script.matchAll(set)].map((m) =>
      valueAt(script, m.index + m[0].length, m[1] !== ''),
    );
    const definitions = [...values, ...bodiesOf(script, name)];
    known.set(name, definitions);
    return definitions;
  };
  return (expression) => {
    const followed = new Set<string>();
    const texts = [expression];
    // Grows as it is read: a definition's own names are followed after it.
    for (const text of texts) {
      for (const [name] of text.replace(QUOTED, ' ').matchAll(/[A-Za-z_]\w*/g)) {
        if (followed.has(name) || name.startsWith('TENDB_')) continue;
        followed.add(name);
        const definitions = definitionsOf(name);
        if (definitions === null) return null;
        texts.push(...definitions);
      }
    }
    return texts.slice(1).join('\n');
  };
}

/** Reads `script` and answers where an expression in it gets its text; a name is looked up once. */
export function originsIn(script: string): (expression: string) => Origin {
  const known = new Map<string, Origin>();
  const ofName = (name: string): Origin => {
    if (name.startsWith('TENDB_')) return Origin.Copy;
    const found = known.get(name);
    if (found !== undefined) return found;
    if (known.size >= MAX_VARIABLES) return Origin.Written;
    // While it is being read, a name set from itself is unseen.
    known.set(name, Origin.Unseen);
    const set = new RegExp(
      `(?:^|[\\s;(,]|\\b(?:self|this)\\.)(?:for[ \\t]+${name}[ \\t]+in([ \\t]+)|${name}${ANNOTATION}([ \\t]*):?=(?![=~])[ \\t]*)`,
      'gm',
    );
    const takers = takersOf(script, name);
    const assigned: string[] = [];
    const handed = takers.size > MAX_FUNCTIONS ? new Set<string>() : handedTo(script, takers);
    for (const m of script.matchAll(set)) {
      const start = m.index + m[0].length;
      // Inside a call's brackets it is an argument passed by its name, or a parameter's default.
      const keyed = /[(,]\s*$/.test(script.slice(Math.max(0, m.index - 80), m.index + 1));
      const call = keyed ? callAround(script, m.index) : null;
      if (call === null) assigned.push(valueAt(script, start, (m[1] ?? m[2] ?? '') !== ''));
      else if (takers.has(call)) handed.add(valueAt(script, start, true).trim());
    }
    // Where it is set, a literal beside a copy's value is a default.
    const own = [...assigned, ...answersOf(script, name)].map(of);
    const ownOrigin = own.includes(Origin.Copy)
      ? Origin.Copy
      : own.includes(Origin.Written)
        ? Origin.Written
        : Origin.Unseen;
    // Handed over, each value is what one call uses: it is the copy's only when all are.
    const given =
      takers.size > MAX_FUNCTIONS
        ? [Origin.Written]
        : [...handed]
            .filter((value) => value !== name)
            .map((value) => (/^[A-Za-z_]\w*$/.test(value) ? ofName(value) : of(value)));
    const allCopy = given.length > 0 && given.every((o) => o === Origin.Copy);
    const origin = given.includes(Origin.Written)
      ? Origin.Written
      : allCopy && ownOrigin === Origin.Unseen
        ? Origin.Copy
        : ownOrigin;
    known.set(name, origin);
    return origin;
  };
  const of = (expression: string): Origin => {
    const parts = [...expression.matchAll(PARTS)];
    const isCopy = parts.some((m) =>
      m[2] === undefined ? ofName(m[0]) === Origin.Copy : m[2].includes('TENDB_'),
    );
    if (isCopy) return Origin.Copy;
    // A quoted text, a shell's bare word, a fallback, or a name that is itself written out.
    const written =
      /^\s*(?:(["'])[^"'`{$]*\1\s*$|[\w.-]+$)/.test(expression) ||
      FALLBACK.test(expression) ||
      parts.some((m) => m[2] === undefined && known.get(m[0]) === Origin.Written);
    return written ? Origin.Written : Origin.Unseen;
  };
  return of;
}
