import {
  cutWhole,
  APP_URL_IS_DAEMON,
  AppPreviewHealthState,
  AppPreviewStep,
  SIGN_IN_FAILS_PREFIX,
  type AppPreviewHealthDto,
} from '@10db/contracts';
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
  return masked.length > LINE_MAX ? `${cutWhole(masked, LINE_MAX)}…` : masked;
}

/** The text with every long run holding a digit, and every secret, masked. */
function maskTokens(text: string): string {
  let masked = text.replace(BARE_TOKEN, (run) => (/\d/.test(run) ? MASK : run));
  for (const pattern of SECRET_PATTERNS) masked = masked.replace(pattern, MASK);
  return masked;
}

/**
 * A sentence an agent wrote for the builder, with every address, query string and secret in it masked
 * and nothing cut. Unlike a command's output it is prose: a question keeps its mark, and a long name
 * (a file or a class) is kept, since only a long run holding a digit is taken for a token.
 */
export function maskedProse(text: string): string {
  // 10db's own sign-in sentences name at most a loopback origin, which says which port: it is kept.
  if (isSignInSentence(placed(text).said)) return maskTokens(text);
  return maskTokens(text.replace(ADDRESS, '<address>').replace(QUERY_IN_PROSE, `?${MASK}`));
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

/** An app address as `AppUrl` allows it; a name under `.localhost` may have had a label masked. */
const LOOPBACK_ORIGIN = String.raw`https?://(?:(?:(?:[a-z0-9_-]+|\*\*\*)\.)*localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?/?`;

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
  // The reasons a `SignInError` gives.
  /^The browser could not sign in at the address the dev login printed(?:: (?:the app answered \d{3}|the app did not answer|the page did not load|the page took longer than \d+ s to load|net::ERR_[A-Z0-9_]+))?$/,
  /^The project has no app address$/,
  /^The copy is gone$/,
  /^10db no longer holds the copy's app$/,
];

/**
 * Said when the app a QA lane's copy browser would sign in to is not the one 10db's runtime holds for it:
 * stopped, replaced, or served by another process on the leased address.
 */
export const APP_NOT_HELD_PROBLEM = "10db no longer holds the copy's app";

/** Said when the app started but could not be shown to be the copy's own; it names what the project can fix. */
export const APP_NOT_PROVEN_PROBLEM =
  "10db could not confirm that the app at the copy's address is the one it started: its Compose service must publish the copy's port on 127.0.0.1 only, and its start command must print http://127.0.0.1:<port>";

/** Said when a QA lane's copy was retired or replaced before its browser could be signed in to it. */
export const COPY_GONE_PROBLEM = 'The copy is gone';

/** Said when the kept sign-in holds no cookie of the app's host. */
export const NO_SESSION_PROBLEM = 'The kept sign-in holds no session for this app';

const DEFAULT_LANE_SIGN_IN_PROBLEM = 'The dev login did not sign in';

/** What a failure that happened in a pass's copy leads with, so it is told from the folder's own. */
export const IN_A_COPY = 'In a copy: ';

/** A problem apart from the words saying it happened in a copy. */
function placed(problem: string): { readonly where: string; readonly said: string } {
  return problem.startsWith(IN_A_COPY)
    ? { where: IN_A_COPY, said: problem.slice(IN_A_COPY.length) }
    : { where: '', said: problem };
}

/** Whether the text is one of 10db's own sign-in sentences, whole. */
function isSignInSentence(text: string): boolean {
  return (
    text === APP_URL_IS_DAEMON ||
    text === NO_SESSION_PROBLEM ||
    LANE_SIGN_IN_SENTENCES.some((sentence) => sentence.test(text))
  );
}

/**
 * A sign-in problem as a lane may read it: one sentence of a closed set, never a command's output, saying
 * still that it was in a copy. The app's start failure carries the start command's output tail, so only its
 * first words are kept; every other text outside the set, a passing sentence with more after it included,
 * becomes the default.
 */
export function laneSignInProblem(problem: string): string {
  const { where, said } = placed(problem);
  if (said.startsWith('The app did not start')) return `${where}The app did not start`;
  return `${where}${isSignInSentence(said) ? maskTokens(said) : DEFAULT_LANE_SIGN_IN_PROBLEM}`;
}

/** The health line's sentence for a sign-in that fails with this problem, masked. */
export function signInFailsSentence(problem: string): string {
  return `${SIGN_IN_FAILS_PREFIX}${maskedProse(problem).trim().replace(/\.+$/, '')}.`;
}

/**
 * A failed sign-in as its card states it: the health line's own sentence, or the problem said the same
 * way when the line is about something else.
 */
export function statedSignInFailure(
  health: Pick<AppPreviewHealthDto, 'state' | 'step' | 'sentence'>,
  problem: string,
): string {
  return health.state === AppPreviewHealthState.Failing && health.step === AppPreviewStep.SignIn
    ? health.sentence
    : signInFailsSentence(problem);
}
