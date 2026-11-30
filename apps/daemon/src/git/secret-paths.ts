import { basename, join } from 'node:path';
import { InvalidError } from '@10db/contracts';
import { foldPathCase, isSecretFileName } from '../guard';
import { SandboxProfileError, secretFilesIn } from '../sandbox';

/**
 * Which files a commit never takes: a `.env*` file that is no template, and every file the sandbox keeps a
 * session from reading. A commit would put their content in git's objects, which a session can read and a
 * push sends out.
 */

/** What a commit does with a secret file among its paths: refuse the whole call, or commit the rest. */
export const SecretHandling = { Refuse: 'refuse', LeaveOut: 'leave_out' } as const;
export type SecretHandling = (typeof SecretHandling)[keyof typeof SecretHandling];

/**
 * The paths among `paths` (relative to the checkout, which `roots` name as given and as resolved) that a sandboxed session may not read: a `.env*` file that is no template, or
 * one of `secretFiles`. A commit would put them in git's objects, which the session can read.
 */
export function secretsAmong(
  roots: readonly string[],
  paths: readonly string[],
  secretFiles: readonly string[],
): string[] {
  const listed = secretFiles.map(foldPathCase);
  return paths.filter(
    (path) =>
      isSecretFileName(basename(path)) ||
      roots.some((root) => {
        const folded = foldPathCase(join(root, path));
        // A listed folder holds everything under it, as the sandbox's read rule for it does.
        return listed.some((secret) => folded === secret || folded.startsWith(`${secret}/`));
      }),
  );
}

/** The refusal of a commit that would take `secrets`. */
export function secretRefusal(secrets: readonly string[]): InvalidError {
  const one = secrets.length === 1;
  return new InvalidError(
    `${secrets.join(', ')} ${one ? 'is a secret file' : 'are secret files'} the session may not read, so ${one ? 'it is' : 'they are'} never committed. Add ${one ? 'it' : 'them'} to .gitignore, or name the paths to commit.`,
  );
}

/**
 * The sandbox's secret list for the checkout at real path `real`, absolute. A folder the walk can't list could
 * hide one, so nothing is committed then.
 */
export async function listedSecrets(real: string): Promise<string[]> {
  try {
    return await secretFilesIn(real);
  } catch (error) {
    if (!(error instanceof SandboxProfileError)) throw error;
    throw new InvalidError(
      `10db could not check ${real} for secret files, so nothing was committed: ${error.message}`,
    );
  }
}
