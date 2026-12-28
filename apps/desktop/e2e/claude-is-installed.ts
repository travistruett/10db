import type { Page } from '@playwright/test';
import type { ToolName } from '@10db/contracts';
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

type Tool = z.infer<typeof SystemAnswer>['tools'][number];

/** Answers the system check with each tool it reports filled in by `fill`. */
async function answerSystem(page: Page, fill: (tool: Tool) => void): Promise<void> {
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
    body.tools.forEach(fill);
    await route.fulfill({ response, json: body });
  });
}

/** The Playwright image may have no Claude Code, so the check is answered as if it were found. */
export async function claudeIsInstalled(page: Page): Promise<void> {
  await answerSystem(page, (tool) => {
    if (tool.name === 'claude') {
      tool.path = '/usr/local/bin/claude';
      tool.version = '2.1.299 (Claude Code)';
    }
  });
}

/**
 * The rail's badge counts 10db's own cards, one for each tool the system check does not find, and the check's
 * answer changes as it settles. With every tool found, the badge is the daemon's count. `missing` is reported
 * not found, which is one card of 10db's own.
 */
export async function toolsAreInstalled(page: Page, missing?: ToolName): Promise<void> {
  await answerSystem(page, (tool) => {
    if (tool.name === missing) {
      tool.path = null;
      tool.version = null;
      return;
    }
    tool.path ??= `/usr/local/bin/${tool.name}`;
    tool.version ??= '1.0.0';
  });
}
