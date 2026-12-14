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

/** What whoever ran a command reads when it failed. */
export const failureText = (error: unknown): string =>
  error instanceof TendbError
    ? error.message
    : `Unexpected error: ${error instanceof Error ? error.message : String(error)}`;
