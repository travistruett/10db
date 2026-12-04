import { OUTBOUND_PATTERNS, SECRET_PATTERN_NAMES } from '../stakeholders';

// A command or a reason as the daemon log keeps it: one line, cut short, with every address, query string,
// secret and long token-like run masked, since a command can carry a credential.

const MASK = '***';
const MAX = 200;

const SECRET_PATTERNS: readonly RegExp[] = OUTBOUND_PATTERNS.filter((p) =>
  SECRET_PATTERN_NAMES.includes(p.name),
).map((p) => new RegExp(p.pattern.source, p.pattern.flags.replace('g', '') + 'g'));

const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const QUERY = /\?\S*/g;
const BARE_TOKEN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])/g;

export function escalationLogText(text: string | null | undefined): string {
  let masked = (text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(ADDRESS, '<address>')
    .replace(QUERY, `?${MASK}`)
    .replace(BARE_TOKEN, MASK);
  for (const pattern of SECRET_PATTERNS) masked = masked.replace(pattern, MASK);
  return masked.slice(0, MAX);
}
