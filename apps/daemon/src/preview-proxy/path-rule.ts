export const PathVerdict = { Pass: 'pass', Refuse: 'refuse' } as const;
export type PathVerdict = (typeof PathVerdict)[keyof typeof PathVerdict];

/**
 * Whether a request path may reach the project's dev server. The rule is one list of refusals and passes
 * everything else, so a dev server's own odd paths (Vite's `/node_modules/.vite`, `.pnpm` and `/@fs/` urls) load.
 * Refused: a `..` segment, a NUL, a backslash, a `.git` segment and a segment that names an env file (`.env`,
 * `.env.local`, `.envrc`), each judged on the path as sent and after percent-decoding (the dev server decodes it
 * too) and case-insensitively (the project's folder may be on a case-insensitive volume). `%c0` and `%c1` are refused
 * as well: they only ever begin an overlong spelling of a character such as `.`, which a lax server would read.
 */
export function previewPathVerdict(rawPath: string): PathVerdict {
  if (/%c[01]/i.test(rawPath)) return PathVerdict.Refuse;
  for (const text of [rawPath, decodedPath(rawPath)]) {
    if (text.includes('\0') || text.includes('\\')) return PathVerdict.Refuse;
    for (const segment of text.split('/')) {
      if (isRefusedSegment(segment)) return PathVerdict.Refuse;
    }
  }
  return PathVerdict.Pass;
}

function isRefusedSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  return lower === '..' || lower === '.git' || /^\.env(rc)?($|[^a-z])/.test(lower);
}

/**
 * A path percent-decoded once, each escape to one character. A path that is no valid UTF-8 (`/100%`, `/caf%E9`) is
 * still one a dev server answers, so it is read here as far as it goes instead of being refused.
 */
export function decodedPath(rawPath: string): string {
  return rawPath.replace(/%([0-9a-f]{2})/gi, (_escape, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}
