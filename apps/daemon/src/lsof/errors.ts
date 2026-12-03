/** lsof's output could not be read: malformed `-F` fields, a run that failed, or a timeout. */
export class LsofUnreadableError extends Error {
  override readonly name = 'LsofUnreadableError';
}

/** Node's `code` when it kills a child whose output passed `maxBuffer`; it also sets `killed`, as a timeout does. */
const MAX_BUFFER_CODE = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';

/** Why an lsof run that was killed or never ran failed, worded for the daemon log. */
export function lsofFailureMessage(error: {
  killed?: boolean | undefined;
  code?: unknown;
}): string {
  if (error.code === MAX_BUFFER_CODE) return 'lsof output was too large';
  if (error.killed === true) return 'lsof timed out';
  return `lsof could not run (${String(error.code)})`;
}
