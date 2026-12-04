/** Where `generate:codex` writes the sampled payloads, inside the generated folder. */
export const FIXTURES_DIR = 'fixtures';

/** The pre-commit hygiene check refuses a file over 1 MB. */
export const MAX_COMMIT_FILE_BYTES = 1024 * 1024;

/**
 * What one fixture file may hold, well under the commit limit so a schema that grows at a pin bump
 * still fits.
 */
export const MAX_FIXTURE_BYTES = 250_000;

export class GeneratedFileTooLargeError extends Error {
  override readonly name = 'GeneratedFileTooLargeError';
}

function limitOf(path: string): number {
  return path.startsWith(`${FIXTURES_DIR}/`) ? MAX_FIXTURE_BYTES : MAX_COMMIT_FILE_BYTES;
}

/**
 * Throws `GeneratedFileTooLargeError` naming every file (keyed by its path in the generated folder)
 * that is over its limit, so a refusal comes before anything is written, never at a commit.
 */
export function checkGeneratedSizes(files: ReadonlyMap<string, Buffer>): void {
  const tooLarge = [...files]
    .filter(([path, bytes]) => bytes.length > limitOf(path))
    .map(
      ([path, bytes]) => `${path} (${String(bytes.length)} bytes, limit ${String(limitOf(path))})`,
    );
  if (tooLarge.length > 0)
    throw new GeneratedFileTooLargeError(
      `Over the size a commit allows, so nothing was written: ${tooLarge.join(', ')}`,
    );
}
