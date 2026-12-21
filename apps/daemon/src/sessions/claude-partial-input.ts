/** A top-level string field of a tool input that is still streaming, with whether its closing quote has come. */
export interface PartialString {
  readonly value: string;
  readonly complete: boolean;
}

const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
};

/** Reads a JSON string starting after its opening quote; null `end` when the text stops inside it. */
function readString(
  json: string,
  from: number,
): { readonly value: string; readonly end: number | null } {
  let value = '';
  let i = from;
  while (i < json.length) {
    const ch = json.charAt(i);
    if (ch === '"') return { value, end: i + 1 };
    if (ch !== '\\') {
      value += ch;
      i += 1;
      continue;
    }
    const next = json.charAt(i + 1);
    if (next === 'u') {
      const hex = json.slice(i + 2, i + 6);
      // A cut escape is not text yet: the string stops before it.
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
      value += String.fromCharCode(Number.parseInt(hex, 16));
      i += 6;
      continue;
    }
    if (next === '') break;
    value += ESCAPES[next] ?? next;
    i += 2;
  }
  return { value, end: null };
}

/** The index after the value that starts at `from`, or null when the text stops inside it. */
function skipValue(json: string, from: number): number | null {
  let depth = 0;
  let i = from;
  while (i < json.length) {
    const ch = json.charAt(i);
    if (ch === '"') {
      const str = readString(json, i + 1);
      if (str.end === null) return null;
      i = str.end;
      if (depth === 0) return i;
      continue;
    }
    if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
      if (depth < 0) return i;
    } else if (depth === 0 && (ch === ',' || ch === '}')) return i;
    i += 1;
  }
  return null;
}

/**
 * The top-level string fields of a JSON object that has streamed only so far, tolerant of every cut:
 * a string still open gives what it has so far, flagged incomplete. Fields of nested values and
 * values that aren't strings are skipped. Never throws.
 */
export function partialStrings(json: string): ReadonlyMap<string, PartialString> {
  const found = new Map<string, PartialString>();
  let i = json.indexOf('{');
  if (i < 0) return found;
  i += 1;
  while (i < json.length) {
    const ch = json.charAt(i);
    if (ch === '}') break;
    if (ch !== '"') {
      i += 1;
      continue;
    }
    const key = readString(json, i + 1);
    if (key.end === null) break;
    i = key.end;
    while (i < json.length && /\s/.test(json.charAt(i))) i += 1;
    if (json.charAt(i) !== ':') break;
    i += 1;
    while (i < json.length && /\s/.test(json.charAt(i))) i += 1;
    if (i >= json.length) break;
    if (json.charAt(i) === '"') {
      const str = readString(json, i + 1);
      found.set(key.value, { value: str.value, complete: str.end !== null });
      if (str.end === null) break;
      i = str.end;
      continue;
    }
    const after = skipValue(json, i);
    if (after === null) break;
    i = after;
  }
  return found;
}
