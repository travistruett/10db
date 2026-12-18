import { InvalidError } from '@10db/contracts';
import { OUTBOUND_PATTERNS, SECRET_PATTERN_NAMES } from '../stakeholders';

// The one secret check a file handed to a session passes: the key-shaped patterns of the outbound scan, as
// gitleaks looks for keys. A `password = …` line and a `--password …` flag are left out: a spec, a README
// or a config sample is full of them.

const KEY_PATTERNS = OUTBOUND_PATTERNS.filter(
  (p) =>
    SECRET_PATTERN_NAMES.includes(p.name) &&
    p.name !== 'credential_assignment' &&
    p.name !== 'credential_flag',
);

/** Lines scanned between yields, so a long file never holds the daemon's thread for long. */
const LINES_PER_TURN = 2_000;

const nextTurn = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/**
 * Throws InvalidError naming the file, the first line that holds something key-shaped and the pattern it
 * matched (never the match itself), and saying that nothing was kept.
 */
export async function refuseSecrets(name: string, text: string): Promise<void> {
  const lines = text.split(/\r?\n/);
  for (let start = 0; start < lines.length; start += LINES_PER_TURN) {
    if (start > 0) await nextTurn();
    const end = Math.min(start + LINES_PER_TURN, lines.length);
    for (let index = start; index < end; index += 1) {
      const line = lines[index] ?? '';
      const hit = KEY_PATTERNS.find(({ pattern }) => pattern.test(line));
      if (hit !== undefined)
        throw new InvalidError(
          `${name} looks like it holds a secret (${hit.name} on line ${String(index + 1)}), so 10db kept nothing; remove it and attach the file again`,
        );
    }
  }
}
