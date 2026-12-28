/** The byte `\x` stands for in a path git quotes. */
const SIMPLE_ESCAPES: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  f: 12,
  n: 10,
  r: 13,
  t: 9,
  v: 11,
  '"': 34,
  '\\': 92,
};

/**
 * A path as git prints it: plain, or in double quotes with C escapes and non-ASCII bytes as octal
 * (`core.quotePath`). Anything else is returned as it is.
 */
export function unquotePath(text: string): string {
  if (text.length < 2 || !text.startsWith('"') || !text.endsWith('"')) return text;
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  const body = text.slice(1, -1);
  for (let i = 0; i < body.length; i += 1) {
    const char = body.charAt(i);
    if (char !== '\\') {
      bytes.push(...encoder.encode(char));
      continue;
    }
    const octal = /^[0-7]{1,3}/.exec(body.slice(i + 1))?.[0];
    if (octal !== undefined) {
      bytes.push(parseInt(octal, 8) & 0xff);
      i += octal.length;
      continue;
    }
    const next = body.charAt(i + 1);
    const simple = SIMPLE_ESCAPES[next];
    if (Object.hasOwn(SIMPLE_ESCAPES, next) && simple !== undefined) bytes.push(simple);
    else bytes.push(...encoder.encode(`\\${next}`));
    i += 1;
  }
  return new TextDecoder().decode(Uint8Array.from(bytes));
}
