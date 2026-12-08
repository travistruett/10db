import { describe, expect, it } from 'vitest';
import { createGh, GhFailure, type GhCall } from './gh';

/**
 * What gh 2.83.2 prints for a head commit with no checks. Captured from the gh binary with a local
 * server standing in for GitHub (`statusCheckRollup: null`), so GitHub's own answer is not shown.
 */
const SPIKE_NO_CHECKS = {
  exitCode: 1,
  stdout: '',
  stderr: "no checks reported on the 'feature' branch\n",
};

const CALL: GhCall = { env: {}, timeoutMs: 1000 };
const PR = { repo: 'owner/repo', url: 'https://github.com/owner/repo/pull/1' };

const readOf = (stderr: string) =>
  createGh(() => Promise.resolve({ ...SPIKE_NO_CHECKS, stderr })).prRequiredChecks(PR, CALL);

describe('required checks of a head with no checks', () => {
  it('reads gh’s message as none, and as a failure when anything else is on stderr', async () => {
    await expect(readOf(SPIKE_NO_CHECKS.stderr)).resolves.toMatchObject({ state: 'none' });
    await expect(readOf(`HTTP 502\n${SPIKE_NO_CHECKS.stderr}`)).rejects.toMatchObject({
      kind: GhFailure.Failed,
    });
  });
});
