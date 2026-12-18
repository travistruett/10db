import type { Page } from '@playwright/test';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';

const SystemAnswer = z.looseObject({
  tools: z.array(
    z.looseObject({
      name: z.string(),
      path: z.string().nullable(),
      version: z.string().nullable(),
    }),
  ),
});

/** The Playwright image may have no Claude Code, so the check is answered as if it were found. */
export async function claudeIsInstalled(page: Page): Promise<void> {
  await page.route(`${daemonUrl}/system*`, async (route) => {
    // A reload cuts off the poll in flight: it is tried once more, else dropped, and the app polls again.
    const response = await route
      .fetch({ maxRetries: 2 })
      .catch(() => route.fetch({ maxRetries: 2 }).catch(() => null));
    if (response === null) {
      await route.abort().catch(() => undefined);
      return;
    }
    // A page on 10db's own dev UI holds a token that may not read `/system`: its refusal passes through.
    if (!response.ok()) {
      await route.fulfill({ response });
      return;
    }
    const body = SystemAnswer.parse(await response.json());
    for (const tool of body.tools) {
      if (tool.name === 'claude') {
        tool.path = '/usr/local/bin/claude';
        tool.version = '2.1.299 (Claude Code)';
      }
    }
    await route.fulfill({ response, json: body });
  });
}
