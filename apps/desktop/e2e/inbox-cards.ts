import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';
import { auth } from './shape-project';

// Steps the Inbox specs share: reading the open cards, answering a spec's own, and the tools the rail's badge needs found.

export const OpenCards = z.array(
  z.looseObject({
    id: z.string(),
    projectId: z.string(),
    title: z.string(),
    options: z.array(z.looseObject({ label: z.string() })),
  }),
);

/** Answers every card the given projects left open, so later specs read no stray cards. */
export async function resolveCards(
  request: APIRequestContext,
  projectIds: readonly string[],
): Promise<void> {
  const response = await request.get(`${daemonUrl}/inbox?state=OPEN`, {
    headers: auth,
    maxRetries: 2,
  });
  const own = OpenCards.parse(await response.json()).filter((card) =>
    projectIds.includes(card.projectId),
  );
  for (const card of own) {
    // An out-of-moves card's first answer starts more work; Drop It ends it.
    const choice = card.options.find((option) => option.label === 'Drop It') ?? card.options[0];
    const answered = await request.post(`${daemonUrl}/inbox/${card.id}/answer`, {
      headers: auth,
      // A flag closes on any word; a question needs one of its options, and records nothing.
      data: choice === undefined ? { choice: 'dismissed' } : { choice: choice.label, record: null },
    });
    expect(answered.ok()).toBe(true);
  }
}

const SystemAnswer = z.looseObject({
  tools: z.array(
    z.looseObject({
      name: z.string(),
      path: z.string().nullable(),
      version: z.string().nullable(),
    }),
  ),
});

/**
 * The rail's badge counts 10db's own cards, one for each tool the system check does not find, and the check's
 * answer changes as it settles. With every tool found, the badge is the daemon's count.
 */
export async function toolsAreInstalled(page: Page): Promise<void> {
  await page.route(`${daemonUrl}/system*`, async (route) => {
    const response = await route.fetch({ maxRetries: 2 });
    const body = SystemAnswer.parse(await response.json());
    for (const tool of body.tools) {
      tool.path ??= `/usr/local/bin/${tool.name}`;
      tool.version ??= '1.0.0';
    }
    await route.fulfill({ response, json: body });
  });
}
