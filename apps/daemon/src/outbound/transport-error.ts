import { z } from 'zod';

// Socket-level failures of an outbound call. `EPIPE` is left out: it is also what a closed stdout
// or child pipe raises, which is not an outbound call.
const SOCKET_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const Coded = z.object({
  code: z.string().optional(),
  cause: z.unknown().optional(),
  syscall: z.string().optional(),
  spawnargs: z.unknown().optional(),
});

// A child process that hits its timeout (`execFileSync`, `spawnSync`) throws with `ETIMEDOUT` too,
// and carries `spawnargs` and a `spawn…` syscall. That is not an outbound call and stays fatal.
const isChildProcessError = (error: z.infer<typeof Coded>): boolean =>
  error.spawnargs !== undefined || error.syscall?.startsWith('spawn') === true;

const isTransportCode = (error: z.infer<typeof Coded>): boolean =>
  error.code !== undefined &&
  !isChildProcessError(error) &&
  (error.code.startsWith('UND_ERR_') ||
    error.code.startsWith('ERR_HTTP2_') ||
    SOCKET_CODES.has(error.code));

/**
 * Whether `error` is a failed outbound connection: one of the HTTP client's own errors, an HTTP/2
 * session error or a socket error, on the error itself or on its `cause` (a failed fetch rejects
 * with a `TypeError` whose cause carries the code). An error from a child process never is.
 */
export function isOutboundTransportError(error: unknown): boolean {
  const coded = Coded.safeParse(error);
  if (!coded.success) return false;
  if (isTransportCode(coded.data)) return true;
  const cause = Coded.safeParse(coded.data.cause);
  return cause.success && isTransportCode(cause.data);
}
