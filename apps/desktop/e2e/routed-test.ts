import { test as base } from '@playwright/test';
import { startFileDaemon, type FileDaemon } from './file-daemon';
import { withResetRetries } from './retrying-request';

/**
 * Playwright's test, with three changes every spec gets:
 *
 * - A daemon of its own for the spec file. The config makes one project per file, so a worker serves one
 *   file; this worker-scoped fixture resets the worker's folders from the templates, starts the daemon
 *   before the file's first test and stops it after its last. A failed test discards the worker, so the
 *   file's remaining tests start a fresh daemon: a file whose later tests need an earlier one's state is
 *   a serial block.
 * - A page that drops its routes when the test ends. The app keeps polling `/system`, which
 *   `claudeIsInstalled` answers through a route; a callback still running when the test ends would
 *   otherwise fail that test, or the next one in the worker, with "Test ended" or "Response has been
 *   disposed".
 * - A request context that retries a reset connection on every call, so an API request that reuses a
 *   keep-alive socket the daemon closed does not fail the spec.
 */
export const test = base.extend<object, { fileDaemon: FileDaemon }>({
  fileDaemon: [
    // Playwright reads a fixture's dependencies from the first parameter, which must be a destructuring pattern.
    // oxlint-disable-next-line no-empty-pattern -- the daemon needs no other fixture
    async ({}, use) => {
      const daemon = await startFileDaemon();
      try {
        await use(daemon);
      } finally {
        await daemon.stop();
      }
    },
    // Setup waits up to 60 s for /health and teardown up to 30 s for the exit, so the fixture's own limit holds both.
    { scope: 'worker', auto: true, timeout: 120_000 },
  ],
  page: async ({ page }, use) => {
    await use(page);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  },
  request: async ({ request }, use) => {
    await use(withResetRetries(request));
  },
});
