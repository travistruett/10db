import { expect, type Locator, type Page } from '@playwright/test';
import { sendLine } from './new-plan-session';
import { openProject, startSession } from './open-session';
import { test } from './routed-test';

// A chat goes on in a fresh session from the note its agent writes first: by itself past the context limit, and on
// Start Fresh Now, which waits for background work. script-book.json scripts each chat, one step list per session, and
// a fresh session answers only where its prompt holds the note.

const FILES = { 'src/login.ts': 'export const login = () => null;\n' };
const NOTED = 'Continued in a fresh session from the hand-off note above.';

/** A whole line of the thread: the announcer says a reply again, inside a longer one. */
const line = (page: Page, text: string): Locator => page.getByText(text, { exact: true });
const ring = (page: Page, percent: number): Locator =>
  page.getByRole('button', { name: new RegExp(`^${String(percent)}% of the context used`) });

test('a chat past its limit writes a hand-off note, and a fresh session answers from it', async ({
  page,
  request,
}) => {
  await openProject(page, request, 'fresh-limit', FILES);
  await startSession(page, 'Tidy the login retry');
  await expect(line(page, 'The retry now waits for the token.')).toBeVisible();

  await expect(line(page, 'Writing a hand-off note')).toBeVisible();
  await expect(line(page, 'Next step: add the retry test.')).toBeVisible();
  await expect(line(page, NOTED)).toBeVisible();

  await sendLine(page, 'Tidy the login retry and tell me which files matter');
  await expect(line(page, 'src/login.ts matters, and we retry once.')).toBeVisible();
  await ring(page, 12).click();
  await expect(page.getByRole('button', { name: 'Start Fresh Now' })).toBeEnabled();
});

test('at phone width, Start Fresh Now waits for the background work, says so, then writes the note', async ({
  page,
  request,
}) => {
  await openProject(page, request, 'fresh-press', FILES);
  await startSession(page, 'Watch the login tests');
  await expect(line(page, 'The tests are running in the background.')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });

  await ring(page, 30).click();
  await page.getByRole('button', { name: 'Start Fresh Now' }).click();
  const waits = line(
    page,
    'A fresh start is waiting for this turn and its background work to finish.',
  );
  await expect(waits).toBeVisible();
  await expect(page.getByRole('button', { name: '1 in the background' })).toBeVisible();

  await sendLine(page, 'Now finish the watch run');
  await expect(line(page, 'The watch run passed.')).toBeVisible();
  await expect(line(page, 'Next step: add a test for the retry.')).toBeVisible();
  await expect(line(page, NOTED)).toBeVisible();
  await expect(waits).toHaveCount(0);

  await sendLine(page, 'Watch the login tests again and say what we decided');
  await expect(line(page, 'We decided to watch them while we edit.')).toBeVisible();
  await expect(ring(page, 8)).toBeVisible();
});
