import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Where the daemon notes each step of its start, one JSON object per line, for the desktop shell to read
 * and show on the startup screen before the API is up. Its name matches `BOOT_STEPS_FILE` in
 * `apps/desktop/src-tauri/src/startup_status.rs`.
 */
export const BOOT_STEPS_FILE = 'boot-steps.jsonl';

export interface BootSteps {
  /** Notes that the start has reached `label`, a step named as work in progress ("Opening the database"). */
  readonly reached: (label: string) => void;
}

/**
 * Starts a fresh list of steps in `dataDir`. A step that can't be written is left out: the list is for the
 * builder to watch, and no start may fail on it.
 */
export function startBootSteps(dataDir: string, now: () => number): BootSteps {
  const path = join(dataDir, BOOT_STEPS_FILE);
  try {
    writeFileSync(path, '');
  } catch {
    // The list stays empty; the shell shows the steps it knows itself.
  }
  return {
    reached(label) {
      try {
        appendFileSync(path, `${JSON.stringify({ label, at: now() })}\n`);
      } catch {
        // See above.
      }
    },
  };
}
