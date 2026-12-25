import type { z } from 'zod';

/** Characters that can hide, reorder or add lines to text the builder reads. */
const UNSAFE_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Text a repo file has a part in, with every unsafe character shown as `\n` or `\u{…}`. */
export function shownText(text: PropertyKey): string {
  return String(text).replace(UNSAFE_CHARS, (c) =>
    c === '\n' ? '\\n' : `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`,
  );
}

/**
 * A repo config file's validation issues as one line for a flag. A key the repo wrote is part of an
 * issue's path and message, so both are escaped: it can add no line to the flag and reorder none of
 * its text.
 */
export function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((i) => `${i.path.map(shownText).join('.') || '(root)'}: ${shownText(i.message)}`)
    .join('; ');
}

/** Only the paths of a config's validation issues, each escaped, for a reason that may quote no value. */
export function describeIssuePaths(error: z.ZodError): string {
  return [...new Set(error.issues.map((i) => i.path.map(shownText).join('.') || '(root)'))].join(
    ', ',
  );
}
