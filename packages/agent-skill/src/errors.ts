/** A failure the skill reports in words to whoever ran it; `status` is the HTTP status when one caused it. */
export class TendbError extends Error {
  override readonly name: string = 'TendbError';
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}

/** No answer came from the app at all; the words hold only what the skill read on this Mac. */
export class AppUnreachableError extends TendbError {
  override readonly name = 'AppUnreachableError';
}

/** The command line named no command, or one the skill doesn't have. */
export class UnknownCommandError extends TendbError {
  override readonly name = 'UnknownCommandError';
}

/**
 * Fixed words for each way the app can turn a read down, so a server's body or message is never shown: only
 * what the skill read on this Mac passes through, when the app could not be reached at all.
 */
export function fixedRefusal(
  e: TendbError,
  words: {
    readonly unreadable: string;
    readonly failed: string;
    readonly byStatus?: Readonly<Record<number, string>>;
  },
): TendbError {
  if (e instanceof AppUnreachableError) return e;
  if (e.status === null) return new TendbError(words.unreadable);
  const own = words.byStatus?.[e.status];
  if (own !== undefined) return new TendbError(own, e.status);
  switch (e.status) {
    case 401:
      return new TendbError('10db refused the token (401). Restart the app or rerun.', 401);
    case 409:
      return new TendbError(
        "This 10db-task skill isn't the one this 10db app ships. Restart 10db to update it.",
        409,
      );
    default:
      return new TendbError(words.failed, e.status);
  }
}

/** What whoever ran a command reads when it failed. */
export const failureText = (error: unknown): string =>
  error instanceof TendbError
    ? error.message
    : `Unexpected error: ${error instanceof Error ? error.message : String(error)}`;
