export const PathVerdict = { Pass: 'pass', Refuse: 'refuse' } as const;
export type PathVerdict = (typeof PathVerdict)[keyof typeof PathVerdict];

/**
 * Whether a request path may reach the project's dev server. The rule is one list of refusals and passes
 * everything else, so a dev server's own odd paths (Vite's `/node_modules/.vite`, `.pnpm` and `/@fs/` urls) load.
 * Refused: a `..` segment, a NUL, a backslash, a `.git` segment and a `.env*` segment, each judged on the path
 * after percent-decoding (the dev server decodes it too) and case-insensitively (the project's folder may be on a
 * case-insensitive volume). A path that does not decode is refused.
 */
export function previewPathVerdict(rawPath: string): PathVerdict {
  const decoded = decodeOnce(rawPath);
  if (decoded === null) return PathVerdict.Refuse;
  // Refused on the raw text too, so a second round of encoding cannot hide a segment from one check.
  for (const text of [rawPath, decoded]) {
    if (text.includes('\0') || text.includes('\\')) return PathVerdict.Refuse;
    for (const segment of text.split('/')) {
      if (isRefusedSegment(segment)) return PathVerdict.Refuse;
    }
  }
  return PathVerdict.Pass;
}

function isRefusedSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  return lower === '..' || lower === '.git' || lower.startsWith('.env');
}

function decodeOnce(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}
