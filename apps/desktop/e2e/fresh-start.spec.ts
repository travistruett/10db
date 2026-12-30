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
/** The open card's choice of when the chat starts fresh. */
const choice = (page: Page, name: 'Standard' | 'Longer'): Locator =>
  page.getByRole('radiogroup', { name: 'Starts fresh' }).getByRole('radio', { name });
const startsFreshPast = (percent: number): string =>
  `Past ${String(percent)}%, the agent writes a hand-off note and the chat continues in a fresh session.`;

async function choose(page: Page, name: 'Standard' | 'Longer'): Promise<void> {
  // The radio itself is hidden: its label is what a finger presses.
  await page.getByRole('radiogroup', { name: 'Starts fresh' }).getByText(name).click();
  await expect(choice(page, name)).toBeChecked();
}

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

test('a chat set to Longer keeps its session past the Standard limit, and starts fresh at its own', async ({
  page,
  request,
  fileDaemon,
}) => {
  await openProject(page, request, 'fresh-longer', FILES);
  await startSession(page, 'Map the long refactor');
  await expect(line(page, 'The refactor has three parts.')).toBeVisible();

  await ring(page, 40).click();
  await expect(choice(page, 'Standard')).toBeChecked();
  await expect(line(page, startsFreshPast(70))).toBeVisible();
  await choose(page, 'Longer');
  await expect(
    line(page, 'Longer starts with your next message, once nothing runs in the background.'),
  ).toBeVisible();

  await page.keyboard.press('Escape');
  await sendLine(page, 'Map part one');
  await expect(line(page, 'Part one is mapped.')).toBeVisible();
  await ring(page, 72).click();
  await expect(line(page, startsFreshPast(75))).toBeVisible();
  await expect(line(page, 'Writing a hand-off note')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await sendLine(page, 'Map part two');
  await expect(line(page, 'Part two is mapped.')).toBeVisible();
  await expect(line(page, 'Next step: map part three.')).toBeVisible();
  await expect(line(page, NOTED)).toBeVisible();
  await sendLine(page, 'Map the long refactor and say what is left');
  await expect(line(page, 'Part three is left, in src/login.ts.')).toBeVisible();

  // The choice is the chat's own and is stored: another chat is on Standard, and 10db started again still has it.
  const longer = page.url();
  await startSession(page, 'Watch the login tests');
  await ring(page, 30).click();
  await expect(choice(page, 'Standard')).toBeChecked();
  await fileDaemon.kill();
  await fileDaemon.restart();
  await page.goto(longer);
  await ring(page, 5).click();
  await expect(choice(page, 'Longer')).toBeChecked();
  await expect(line(page, startsFreshPast(75))).toBeVisible();
});

test('at phone width, a chat put back on Standard past its limit finishes its turn, then starts fresh', async ({
  page,
  request,
}) => {
  await openProject(page, request, 'fresh-back', FILES);
  await startSession(page, 'Trace the slow sign-in');
  await expect(line(page, 'The slow part is the token.')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await ring(page, 20).click();
  await choose(page, 'Longer');
  await page.keyboard.press('Escape');

  await sendLine(page, 'Read every caller');
  await expect(line(page, 'Reading every caller.')).toBeVisible();
  await ring(page, 60).click();
  await choose(page, 'Standard');
  // 70% of the window the agent has by itself is 28% of the raised one, which this session was opened with.
  await expect(line(page, startsFreshPast(28))).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await expect(line(page, 'Writing a hand-off note')).toHaveCount(0);

  await sendLine(page, 'Name the slowest');
  await expect(line(page, 'The slowest caller is the retry.')).toBeVisible();
  await expect(line(page, 'Next step: time the retry.')).toBeVisible();
  await expect(line(page, NOTED)).toBeVisible();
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
