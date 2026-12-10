/** What `\x` stands for in a path git quotes. */
const ESCAPES: Readonly<Record<string, string>> = {
  a: '\x07',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
};

/** A C-style quoted path (git quotes names with unusual bytes), as the UTF-8 text it spells. */
export function unquotePath(quoted: string): string {
  const bytes: number[] = [];
  const inner = quoted.slice(1, -1);
  for (let i = 0; i < inner.length; i++) {
    const ch = inner.charAt(i);
    if (ch !== '\\') {
      bytes.push(...Buffer.from(ch, 'utf8'));
      continue;
    }
    const next = inner.charAt(++i);
    const octal = /^[0-7]{3}/.exec(inner.slice(i, i + 3));
    if (octal !== null) {
      bytes.push(Number.parseInt(octal[0], 8));
      i += 2;
    } else bytes.push(...Buffer.from(ESCAPES[next] ?? next, 'utf8'));
  }
  return Buffer.from(bytes).toString('utf8');
}
