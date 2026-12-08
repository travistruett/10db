import { APP_URL_IS_DAEMON } from '@10db/contracts';
import { OUTBOUND_PATTERNS, SECRET_PATTERN_NAMES } from '../stakeholders';

// What a dev login printed, fit to show the builder: its last lines with every sign-in address, token
// and secret masked, since the command's own output holds the credential it signs a browser in with.

/** How many of the command's last lines are shown. */
const SHOWN_LINES = 12;

/** The longest line shown; a longer one is cut. */
const LINE_MAX = 300;

const MASK = '***';

const SECRET_PATTERNS: readonly RegExp[] = OUTBOUND_PATTERNS.filter((p) =>
  SECRET_PATTERN_NAMES.includes(p.name),
).map((p) => new RegExp(p.pattern.source, p.pattern.flags.replace('g', '') + 'g'));

/** An absolute address: scheme, host and everything after, which may carry a token. */
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;

/** A route's query string: it may be the token. */
const QUERY = /\?\S*/g;

/** A long run of token characters: a bare token or session id that no pattern names. */
const BARE_TOKEN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])/g;

/** A query string in a sentence: a question mark with a name right after it, so a question's own mark is kept. */
const QUERY_IN_PROSE = /\?[A-Za-z0-9_%][^\s"')]*/g;

/** A line with every address, query and secret in it masked. */
function maskLine(line: string): string {
  let masked = line.replace(ADDRESS, '<address>').replace(QUERY, `?${MASK}`);
  masked = masked.replace(BARE_TOKEN, MASK);
  for (const pattern of SECRET_PATTERNS) masked = masked.replace(pattern, MASK);
  return masked.length > LINE_MAX ? `${masked.slice(0, LINE_MAX)}…` : masked;
}

/**
 * A sentence an agent wrote for the builder, with every address, query string and secret in it masked
 * and nothing cut. Unlike a command's output it is prose: a question keeps its mark, and a long name
 * (a file or a class) is kept, since only a long run holding a digit is taken for a token.
 */
export function maskedProse(text: string): string {
  let masked = text.replace(ADDRESS, '<address>').replace(QUERY_IN_PROSE, `?${MASK}`);
  masked = masked.replace(BARE_TOKEN, (run) => (/\d/.test(run) ? MASK : run));
  for (const pattern of SECRET_PATTERNS) masked = masked.replace(pattern, MASK);
  return masked;
}

/** The last lines of a dev login's output, masked (the last `lines`, 12 by default); empty when it printed none. */
export function loginOutputTail(output: string, lines: number = SHOWN_LINES): string {
  return output
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line !== '')
    .slice(-lines)
    .map(maskLine)
    .join('\n');
}

const LOOPBACK_ORIGIN = String.raw`https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?/?`;

/** The sentences `devLoginProblem`, `signIn` and the pictures' address checks say, whole and nothing else. */
const LANE_SIGN_IN_SENTENCES: readonly RegExp[] = [
  /^The dev login needs Docker: turn on Allow Docker in Settings › Sandbox$/,
  /^The dev login command did not finish in \d+ seconds$/,
  /^The dev login was stopped$/,
  /^The dev login command failed \(exit (?:-?\d+|null)\)$/,
  new RegExp(`^The dev login command printed no address on ${LOOPBACK_ORIGIN}$`),
  new RegExp(
    `^The dev login command printed an address on ${LOOPBACK_ORIGIN}, not on ${LOOPBACK_ORIGIN}: it signs in to another app than this one$`,
  ),
  /^The browser could not sign in at the address the dev login printed$/,
  /^The project has no app address$/,
];

/** Said when the kept sign-in holds no cookie of the app's host. */
export const NO_SESSION_PROBLEM = 'The kept sign-in holds no session for this app';

const DEFAULT_LANE_SIGN_IN_PROBLEM = 'The dev login did not sign in';

/**
 * A sign-in problem as a lane may read it: one sentence of a closed set, never a command's output. The
 * app's start failure carries the start command's output tail, so only its first words are kept; every
 * other text outside the set, a passing sentence with more after it included, becomes the default.
 */
export function laneSignInProblem(problem: string): string {
  if (problem.startsWith('The app did not start')) return 'The app did not start';
  if (problem === APP_URL_IS_DAEMON || problem === NO_SESSION_PROBLEM) return problem;
  return LANE_SIGN_IN_SENTENCES.some((sentence) => sentence.test(problem))
    ? problem
    : DEFAULT_LANE_SIGN_IN_PROBLEM;
}
