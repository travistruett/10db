import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ConversationItemsPage, ConversationOwnerKind } from '@10db/contracts';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { z } from 'zod';
import { WINDOW_CSP } from '../window-csp';
import { claudeIsInstalled } from './claude-is-installed';
import { test } from './routed-test';
import { inConversationColumn } from './conversation-column';
import { daemonUrl } from './daemon-url';
import { expectAccessible } from './expect-accessible';
import { E2E_DATA, E2E_DIR } from './paths';
import { sendLine } from './new-plan-session';
import { resizePage } from './resize-page';
import { auth, createProject } from './shape-project';

// Runs after see-screen.spec.ts and before stakeholder-questions.spec.ts (files run in name order with one worker). It
// adds its own project and drives one chat on the real daemon: the fake adapter answers the first
// message from script-book.json's "Chat: Why does login fail after sleep?", which reads, runs a
// command, names the session, replies in markdown, and after the builder asks for the work as tasks it files a task, starts it,
// and asks to remove the builder's own task, which waits on a card.

const FIRST_LINE = 'Why does login fail after sleep?';

const FILES: Readonly<Record<string, string>> = {
  'src/login.ts': 'export const login = () => null;\n',
  'docs/a b.md': '# Notes\n',
};

const Tasks = z.array(z.looseObject({ id: z.string(), title: z.string() }));
const Workstreams = z.array(z.looseObject({ id: z.string(), projectId: z.string() }));

/** The tool calls in a project's second opinion reviewer conversation, which no screen lists. */
async function reviewerCalls(request: APIRequestContext, projectId: string) {
  const db = new DatabaseSync(join(E2E_DATA, '10db.sqlite'), { readOnly: true });
  const row = db
    .prepare('SELECT id FROM conversations WHERE project_id = ? AND owner_kind = ?')
    .get(projectId, ConversationOwnerKind.SecondOpinion);
  db.close();
  const { id } = z.object({ id: z.string() }).parse(row);
  const answer = await request.get(`${daemonUrl}/conversations/${id}/items`, { headers: auth });
  const { items } = ConversationItemsPage.parse(await answer.json());
  return items.filter((item) => item.kind === 'tool_call');
}

async function setScheme(page: Page, scheme: 'dark' | 'light'): Promise<void> {
  const html = page.locator('html');
  if ((await html.getAttribute('data-mantine-color-scheme')) === scheme) return;
  // The theme is set in Settings › Appearance; here it is written where Mantine keeps it, and the storage
  // event Mantine listens for applies it without leaving the page under test.
  await page.evaluate((value) => {
    const key = 'mantine-color-scheme-value';
    window.localStorage.setItem(key, value);
    window.dispatchEvent(
      new StorageEvent('storage', { key, newValue: value, storageArea: window.localStorage }),
    );
  }, scheme);
  await expect(html).toHaveAttribute('data-mantine-color-scheme', scheme);
}

/** axe over what is drawn, dark then light, at each width. */
async function scan(
  page: Page,
  widths: readonly number[],
  what: string,
  exclude: readonly string[] = [],
): Promise<void> {
  for (const width of widths) {
    await resizePage(page, width, 900);
    for (const scheme of ['dark', 'light'] as const) {
      await setScheme(page, scheme);
      await expectAccessible(page, `${what}, ${String(width)} ${scheme}`, exclude);
    }
  }
  await setScheme(page, 'dark');
  await page.setViewportSize({ width: 1280, height: 900 });
}

/** axe over an open modal, light then dark, set on the page's own attribute so the modal stays open. */
async function scanModal(page: Page, what: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await page.evaluate((value) => {
      document.documentElement.setAttribute('data-mantine-color-scheme', value);
    }, scheme);
    await expectAccessible(page, `${what}, ${scheme}`);
  }
}

/**
 * Closes the open menu with Escape, once the key can reach it. A menu takes focus on a timer after it opens
 * and closes on Escape only from inside; WebKit on Linux leaves focus on the clicked trigger until then, where
 * the key does nothing, and the next click on the trigger would close the menu instead of opening it.
 */
async function escapeMenu(page: Page): Promise<void> {
  const menu = page.getByRole('menu');
  await expect
    .poll(() => menu.evaluate((el) => el.contains(document.activeElement)), {
      message: 'the menu holds focus',
    })
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
}

/** The composer's file input; the empty panel's drop zone and the fresh tab's picker have their own. */
const composerFiles = (page: Page) => page.getByLabel('Choose files', { exact: true });

/** The polite region's messages, as the page recorded them from its first paint. */
function record(): void {
  const announced: string[] = [];
  Object.assign(window, { announced });
  new MutationObserver(() => {
    const said = document.querySelector('[aria-label="Sessions announcements"]')?.textContent ?? '';
    if (said !== '' && announced.at(-1) !== said) announced.push(said);
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

/** A session's row in the panel, by its title. */
const sessionRow = (page: Page, title: RegExp) => page.getByRole('option', { name: title });

const sessionsBadge = (page: Page) =>
  page.getByRole('navigation').getByRole('link', { name: /^Sessions/ });

test('a chat end to end: a mention, a reply, the tasks it files, a judge’s card in the panel and the Inbox, the keys, a reload and Archive', async ({
  page,
  request,
}) => {
  // Fourteen axe scans and a real daemon turn are more than the default two minutes.
  test.setTimeout(300_000);
  const projectId = await createProject(
    request,
    'sessions',
    [{ name: 'repo', globs: ['**'] }],
    FILES,
  );
  const made = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title: 'Hold the line', acceptanceCriteria: ['It holds'], areas: ['repo'] },
  });
  expect(made.ok()).toBe(true);

  await claudeIsInstalled(page);
  await page.addInitScript((id) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
    if (window.localStorage.getItem('mantine-color-scheme-value') === null)
      window.localStorage.setItem('mantine-color-scheme-value', 'dark');
  }, projectId);
  await page.addInitScript(record);

  // ⌘T from the Board opens Sessions on a fresh session.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/board');
  await expect(page.getByRole('button', { name: /^Project: sessions/ })).toBeVisible();
  await page.keyboard.press('Meta+t');
  await expect(page).toHaveURL(/\/sessions\?fresh=/);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await scan(page, [1280, 480], 'a fresh tab');

  // The first line, then an @ file, then Enter: the session is a row in the panel, named by the agent once
  // it calls set_title (the first-line title is gone before a browser can look).
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.click();
  await composer.pressSequentially(`${FIRST_LINE} @log`);
  await page.getByRole('option', { name: /login\.ts/ }).click();
  await composer.press('Enter');
  await expect(sessionRow(page, /Login fails after sleep/)).toBeVisible();
  await inConversationColumn(page.getByRole('main'), composer, 'Sessions at 1280');

  // The reply, in an article headed by the agent's label; its settled work is one Worked row that
  // opens to a read row and a search row.
  const reply = page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Claude Code' }) });
  await expect(reply.getByRole('heading', { name: 'What I found' })).toBeVisible();
  await expect(reply.getByText('const retry = once;')).toBeVisible();
  // The agent's todo list and what it left running sit above the composer.
  await expect(page.getByText('Plan · 1 of 3 done')).toBeVisible();
  await expect(page.getByLabel('Find why the retry is skipped, interrupted')).toBeVisible();
  await expect(page.getByText('Running in the background · 2')).toBeVisible();
  await expect(page.getByText('Subagent · Explore')).toBeVisible();
  await expect(page.getByText('pnpm exec vitest run login.test.ts')).toBeVisible();
  await expect(page.getByText(/Read 1 file/)).toHaveCount(0);
  await reply
    .getByRole('button', { name: /^Worked/ })
    .first()
    .click();
  await expect(page.getByText(/Read 1 file/).first()).toBeVisible();
  await expect(page.getByText(/searched/i).first()).toBeVisible();
  await scan(page, [1280], 'the conversation');

  // A link asks first, in the builder's words, and Cancel leaves the page alone. The dialog's enter animation
  // moves Cancel for its first frames, so Cancel is clicked once the dialog is fully opaque. Its title blanks as
  // it closes, so the wait is for the dialog to unmount, not for a locator by its name to stop matching.
  await reply.getByRole('link', { name: 'the retry notes' }).click();
  const confirm = page.getByRole('dialog', { name: 'Open example.com in your browser?' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveCSS('opacity', '1');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The builder asks for the tasks in words: the task row, its start row, then the judge's card for the builder's own task.
  await sendLine(page, 'File the work we agreed on as tasks on the Board.');
  await expect(page.getByText('Retry login once on a 401').first()).toBeVisible();
  await expect(page.getByText('Added to Ready')).toBeVisible();
  await expect(page.getByText(/Started Retry login once on a 401/)).toBeVisible();
  const card = page.getByRole('region', { name: 'Waiting for your answer' });
  await expect(card).toBeVisible();
  await expect(sessionRow(page, /Login fails after sleep/)).toHaveAttribute(
    'data-state',
    'needs_you',
  );
  await expect(sessionsBadge(page)).toContainText('1 session needs you');
  // The card docks where the composer was, with the input focused; the turn's Stop stays on it.
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0);
  await expect(
    card.getByRole('textbox', { name: 'Tell Claude Code what to do instead' }),
  ).toBeFocused();
  await expect(card.getByRole('button', { name: 'Stop' })).toBeVisible();
  // With a card waiting, the plan and the background tasks fold to their headings, so on a short narrow
  // window the card stays on screen.
  await page.setViewportSize({ width: 480, height: 600 });
  const cardBottom = async (): Promise<number> =>
    card.evaluate((el) => el.getBoundingClientRect().bottom);
  await expect.poll(cardBottom, { message: 'the card’s bottom edge' }).toBeLessThanOrEqual(600);
  await page.setViewportSize({ width: 1280, height: 900 });
  await scan(page, [1280, 480], 'a waiting card');

  // With the tab open the card belongs to the chat: a second tab and ⌘J reach it, and the Inbox leaves it out.
  await page.keyboard.press('Meta+t');
  await expect(page).toHaveURL(/\/sessions\?fresh=/);
  await page.keyboard.press('Meta+j');
  await expect(page).toHaveURL(/\/sessions\?chat=/);
  await page.getByRole('navigation').getByRole('link', { name: 'Inbox' }).click();
  // The list has loaded once a card that is not the chat's is in it; the chat's card is then left out for real.
  await expect(page.getByRole('option', { name: /Task failed: Retry login once/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /Remove “Hold the line”\?/ })).toHaveCount(0);
  // Factory shows the failed run once: as its card's row, whose Answer opens the Inbox.
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Factory/ })
    .click();
  const failedRow = page
    .getByRole('region', { name: 'Needs you and waiting on others' })
    .getByRole('row', { name: /Retry login once on a 401/ });
  await expect(failedRow).toHaveCount(1);
  await expect(failedRow.getByRole('button', { name: 'Answer' })).toBeVisible();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Sessions/ })
    .click();
  // Sessions comes back on the fresh session ⌘T opened; the row is the way to the one that waits.
  await sessionRow(page, /Login fails after sleep/).click();

  // No in the session: the ring and the badge clear, the builder's task stays and the turn ends; the
  // transcript keeps one line of the answer.
  await card.getByRole('button', { name: /^No/ }).click();
  await expect(page.getByText(/You said no to Remove “Hold the line”/)).toBeVisible();
  await expect(sessionRow(page, /Login fails after sleep/)).not.toHaveAttribute(
    'data-state',
    'needs_you',
  );
  await expect(sessionsBadge(page)).not.toContainText('need');
  await expect(page.getByText('I left the other task alone.')).toBeVisible();
  const listed = Tasks.parse(
    await (
      await request.get(`${daemonUrl}/projects/${projectId}/tasks`, {
        headers: auth,
        maxRetries: 2,
      })
    ).json(),
  );
  expect(listed.map((t) => t.title)).toContain('Hold the line');

  // The started task opens on the Board from its row.
  await page.getByRole('link', { name: 'Open on Board' }).first().click();
  await expect(page).toHaveURL(/\/board/);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Sessions/ })
    .click();
  await sessionRow(page, /Login fails after sleep/).click();

  // / lists the session's commands; Esc closes the list.
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.click();
  await box.pressSequentially('/');
  await expect(page.getByRole('option', { name: /compact/ })).toBeVisible();
  await box.press('Escape');
  await expect(page.getByRole('option', { name: /compact/ })).toHaveCount(0);
  await box.fill('');

  // The ⌄ switcher, scanned open; ⌘1, ⌘W and ⌘⇧T.
  await page.getByRole('button', { name: 'Switch session' }).click();
  await expect(page.getByRole('menuitem', { name: /Login fails after sleep/ })).toBeVisible();
  // The menu fades in over 150 ms; axe reads it once it is whole.
  await expect(page.getByRole('menu')).toHaveCSS('opacity', '1');
  // Mantine wraps a menu's items in a focusable presentation div, which axe's aria-required-children
  // rule does not accept as a menu's child; the menu's own items are named and keyed by the tests above.
  await scan(page, [1280], 'the switcher open', ['[data-menu-dropdown]']);
  await page.keyboard.press('Escape');
  // ⌘1 is the first row of the panel, whichever session that is; the row of ours is then clicked and ⌘W closes it.
  await page.keyboard.press('Meta+1');
  await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await sessionRow(page, /Login fails after sleep/).click();
  await page.keyboard.press('Meta+w');
  await expect(sessionRow(page, /Login fails after sleep/)).toHaveCount(0);
  await page.keyboard.press('Meta+Shift+t');
  await expect(sessionRow(page, /Login fails after sleep/)).toBeVisible();

  // What the live region said, read before the reload empties the page's record.
  const saidBeforeReload = await page.evaluate(
    () => (window as unknown as { announced: string[] }).announced,
  );

  // A reload restores the tab from the daemon.
  await sessionRow(page, /Login fails after sleep/).click();
  await page.reload();
  await expect(sessionRow(page, /Login fails after sleep/)).toBeVisible();
  await scan(page, [480], 'the conversation at 480');

  // Full access: on from the ⋯ menu after its confirmation, the badge survives a reload, off from the badge.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'Turn On Full Access' }).click();
  await expect(
    page.getByText('This project’s own settings, hooks and MCP servers load and run too.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Turn On Full Access' }).click();
  await expect(page.getByRole('button', { name: 'Full access' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Full access' })).toBeVisible();
  await page.getByRole('button', { name: 'Full access' }).click();
  await page.getByRole('menuitem', { name: 'Turn Off Full Access' }).click();
  await expect(page.getByRole('button', { name: 'Full access' })).toHaveCount(0);

  // Archive, from the ⋯ menu: the row is gone.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(sessionRow(page, /Login fails after sleep/)).toHaveCount(0);

  // The announcer said a reply and a question, and nothing it should not.
  const announced = await page.evaluate(
    () => (window as unknown as { announced: string[] }).announced,
  );
  expect(
    [...saidBeforeReload, ...announced].some((line) => line.startsWith('Claude Code replied:')),
  ).toBe(true);

  // Later specs read Factory across projects: the task this chat started is stopped.
  const streams = Workstreams.parse(
    await (
      await request.get(`${daemonUrl}/workstreams?active=true`, { headers: auth, maxRetries: 2 })
    ).json(),
  ).filter((w) => w.projectId === projectId);
  for (const stream of streams)
    await request.post(`${daemonUrl}/workstreams/${stream.id}/cancel`, { headers: auth });
});

/** Runs git in a repository, with git's own config kept out. */
function git(repo: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    },
  }).trim();
}

const OpenChats = z.array(
  z.looseObject({
    work: z.looseObject({ worktree: z.string().nullable() }).nullable(),
  }),
);

/** The worktree a session works in, read from the daemon's open chats; the only one the project has. */
async function worktreeOf(request: APIRequestContext, project: string): Promise<string> {
  const chats = OpenChats.parse(
    await (await request.get(`${daemonUrl}/chats?open=1`, { headers: auth, maxRetries: 2 })).json(),
  );
  const found = chats.flatMap((chat) =>
    chat.work?.worktree?.includes(`/${project}-`) ? [chat.work.worktree] : [],
  );
  expect(found).toHaveLength(1);
  return found[0] ?? '';
}

/** A project of its own, the Board open on it and the window set to dark at 1280. */
async function openProject(page: Page, request: APIRequestContext, name: string): Promise<string> {
  const projectId = await createProject(request, name, [{ name: 'repo', globs: ['**'] }], {
    'notes.md': '# Notes\n',
  });
  await claudeIsInstalled(page);
  await page.addInitScript((id) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
    if (window.localStorage.getItem('mantine-color-scheme-value') === null)
      window.localStorage.setItem('mantine-color-scheme-value', 'dark');
  }, projectId);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/board');
  await expect(page.getByRole('button', { name: new RegExp(`^Project: ${name}`) })).toBeVisible();
  return projectId;
}

/** Sends the first line of a fresh session, which the book scripts. */
async function startSession(page: Page, line: string): Promise<void> {
  await page.keyboard.press('Meta+t');
  await expect(page).toHaveURL(/\/sessions\?fresh=/);
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.click();
  await composer.pressSequentially(line);
  await composer.press('Enter');
}

const workBar = (page: Page) => page.getByRole('group', { name: 'Where this work happens' });

test('a session on a new branch: the first change asks, the move cuts a worktree, the edit is not in the checkout, then Commit and Merge into main', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  await openProject(page, request, 'sessions-branch');
  const repo = join(E2E_DIR, 'sessions-branch-repo');
  await startSession(page, 'Edit on a branch');

  // The session read, then went to change a file: the bar asks, and the row says it needs the builder.
  await expect(page.getByText('Reading the notes first.', { exact: true })).toBeVisible();
  await expect(workBar(page)).toBeVisible();
  await expect(page.getByText(/waiting for your choice/)).toBeVisible();
  await scan(page, [1280, 900], 'the work bar');

  // On a New Branch: the same conversation carries on in a worktree, which is the root of its edits.
  await workBar(page).getByRole('button', { name: 'A New Branch' }).click();
  await expect(page.getByText('Wrote the notes.', { exact: true })).toBeVisible();
  await expect(workBar(page)).toHaveCount(0);
  const worktree = await worktreeOf(request, 'sessions-branch');
  expect(worktree).not.toBe(repo);
  expect(git(worktree, 'branch', '--show-current')).toBe('edit-on-a-branch');
  // The e2e daemon runs no sandbox, so the agent's own write is refused; the builder's stand-in lands in
  // the worktree and never in the checkout.
  expect(git(repo, 'status', '--porcelain')).toBe('');
  writeFileSync(join(worktree, 'notes.md'), '# Notes\n\nWritten on a branch.\n');
  expect(git(repo, 'status', '--porcelain')).toBe('');
  expect(readFileSync(join(repo, 'notes.md'), 'utf8')).toBe('# Notes\n');
  await page.reload();
  // The strip under the composer says where the session works, and its count says how much changed.
  await expect(page.getByText(/on edit-on-a-branch · not committed/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Changes: 1 file, 2 added/ })).toBeVisible();

  // Commit lists the file, unchecked as nothing of the session's tools touched it, and commits it.
  await page.getByRole('button', { name: 'Commit', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Commit' });
  await expect(modal.getByRole('textbox', { name: 'Message' })).toHaveValue('Edit on a branch');
  await modal.getByRole('checkbox', { name: 'notes.md' }).check();
  await scanModal(page, 'the commit form');
  await modal.getByRole('button', { name: 'Commit', exact: true }).click();
  await expect(modal).toBeHidden();
  expect(git(worktree, 'log', '-1', '--format=%s')).toBe('Edit on a branch');
  await expect(page.getByText(/1 commit not merged into main/)).toBeVisible();

  // Changes opens as a drawer and Esc closes it.
  await page.getByRole('button', { name: /^Changes/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Changes' });
  await expect(drawer.getByText('notes.md').first()).toBeVisible();
  // Every file is a fold, and the first starts open.
  await expect(drawer.getByRole('button', { name: /^[MADR] notes\.md/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await scan(page, [1280], 'the Changes drawer');
  // Esc closes the drawer while focus is inside it; the scan's last click left it on the rail's toggle.
  await drawer.focus();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  // Merge into main: main has the commit and the checkout has the file.
  await page.getByRole('button', { name: 'Merge into main' }).click();
  await expect.poll(() => git(repo, 'log', 'main', '--format=%s')).toContain('Edit on a branch');
  expect(readFileSync(join(repo, 'notes.md'), 'utf8')).toBe('# Notes\n\nWritten on a branch.\n');
  await expect(page.getByText(/on edit-on-a-branch · nothing ahead of main/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Merge into main/ })).toHaveCount(0);
});

test('the question survives a reload, 1 answers it, and the next session offers that answer, which Enter takes', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  await openProject(page, request, 'sessions-choosing');
  await startSession(page, 'Choose after a reload');
  await expect(workBar(page)).toBeVisible();
  await page.reload();
  await expect(workBar(page)).toBeVisible();
  await expect(sessionRow(page, /Choose after a reload/)).toHaveAttribute(
    'data-state',
    'needs_you',
  );
  // A project that has never answered offers no default.
  await expect(workBar(page).getByText(/last time in this project/)).toHaveCount(0);
  // The daemon holds the question, not the page: its restart is the daemon test's, since the e2e daemon
  // is the runner's to start and stop.
  await page.keyboard.press('1');
  await expect(page.getByText('Wrote the later notes.', { exact: true })).toBeVisible();
  await expect(sessionRow(page, /Choose after a reload/)).not.toHaveAttribute(
    'data-state',
    'needs_you',
  );

  // The next session still starts reading, and its first change offers the last answer: Here, on Enter.
  // No other test sends this line: the fake counts a scripted line's sessions across the whole run, and
  // choosing uses both of a line's scripts.
  await startSession(page, 'Edit here');
  await expect(page.getByText('Reading the todo list first.', { exact: true })).toBeVisible();
  await expect(
    workBar(page).getByText(
      'You chose Your Checkout last time in this project. Press Enter to choose it again.',
    ),
  ).toBeVisible();
  await expect(workBar(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Wrote the todo list.', { exact: true })).toBeVisible();
  await expect(workBar(page)).toHaveCount(0);
  await expect(page.getByText(/ · on main/)).toBeVisible();

  // Make a Board Task says where the task will run and how it lands before anything is created.
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: /^Make a Board Task/ }).click();
  const newTask = page.getByRole('dialog', { name: 'New Task' });
  await expect(newTask.getByRole('status', { name: 'Where this work runs' })).toHaveText(
    'This task runs in Your Folder and lands as a commit on the branch you have out.',
  );
});

test('Archive on a dirty worktree lists what would be lost, deletes it on the builder’s word, and Reopen brings the session back', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  await openProject(page, request, 'sessions-archive');
  await startSession(page, 'Edit then archive');
  await expect(workBar(page)).toBeVisible();
  await workBar(page).getByRole('button', { name: 'A New Branch' }).click();
  await expect(page.getByText('Wrote the dirty notes.', { exact: true })).toBeVisible();
  const worktree = await worktreeOf(request, 'sessions-archive');
  writeFileSync(join(worktree, 'scratch.txt'), 'not committed\n');
  await page.reload();
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByText('scratch.txt')).toBeVisible();
  await scanModal(page, 'the archive question');
  await confirm.getByRole('button', { name: /Archive and Delete/ }).click();
  await expect(sessionRow(page, /Edit then archive/)).toHaveCount(0);
  expect(existsSync(worktree)).toBe(false);

  // Reopen puts the session back on its branch, in a worktree again.
  await page.keyboard.press('Meta+Shift+t');
  await expect(sessionRow(page, /Edit then archive/)).toBeVisible();
  await expect.poll(() => existsSync(worktree)).toBe(true);
  expect(existsSync(join(worktree, 'scratch.txt'))).toBe(false);
  await expect(page.getByText(/ · on edit-then-archive/)).toBeVisible();
});

const WorkstreamNotices = z.array(
  z.looseObject({
    id: z.string(),
    projectId: z.string(),
    notice: z.looseObject({ key: z.string(), line: z.string() }).nullable().optional(),
  }),
);

test('a chat goes to the builder’s terminal and back: the banner, a held message, a task that waits for it, Hand Back and the notice', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  const projectId = await createProject(
    request,
    'sessions-terminal',
    [{ name: 'repo', globs: ['**'] }],
    { 'src/login.ts': 'export const login = () => null;\n' },
  );
  // Copy the Command opens no window, so the run needs no Terminal on the screen.
  const setting = async (terminalApp: 'terminal' | 'copy'): Promise<void> => {
    const saved = await request.patch(`${daemonUrl}/settings/sessions`, {
      headers: auth,
      data: { terminalApp },
    });
    expect(saved.ok()).toBe(true);
  };
  await setting('copy');
  try {
    await claudeIsInstalled(page);
    await page.addInitScript((id) => {
      window.localStorage.setItem('tendb.project', JSON.stringify(id));
      if (window.localStorage.getItem('mantine-color-scheme-value') === null)
        window.localStorage.setItem('mantine-color-scheme-value', 'dark');
    }, projectId);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/board');
    await expect(page.getByRole('button', { name: /^Project: sessions-terminal/ })).toBeVisible();
    await page.keyboard.press('Meta+t');
    await expect(page).toHaveURL(/\/sessions\?fresh=/);

    // A reply gives the chat an agent session to resume.
    const composer = page.getByRole('textbox', { name: 'Message' });
    await composer.click();
    await composer.pressSequentially('Move to the terminal');
    await composer.press('Enter');
    await expect(page.getByText('Ready for the terminal.')).toBeVisible();

    // Open in Terminal warns first; Copy the Command takes the chat and shows the banner.
    await page.getByRole('button', { name: 'Open in Terminal' }).click();
    const popover = page.getByRole('dialog', { name: 'Open in Terminal' });
    await expect(popover.getByText(/runs outside 10db's sandbox/)).toBeVisible();
    await expect(popover.getByText('Your folder is held until you hand back.')).toBeVisible();
    await popover.getByRole('button', { name: 'Copy the Command' }).click();
    const banner = page.getByRole('region', { name: 'In Your Terminal' });
    await expect(banner).toBeVisible();
    await expect(page.getByText(/ · in your terminal since \d\d:\d\d$/)).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Hand Back' })).toBeFocused();
    await scan(page, [1280, 480], 'a chat in the terminal');

    // A message typed meanwhile is held.
    await composer.click();
    // The fake agent scripts a chat by the line it starts with, so the held message starts with it again.
    await composer.pressSequentially('Move to the terminal again');
    await composer.press('Enter');
    await expect(page.getByText('Held until you hand back', { exact: true })).toBeVisible();

    // A task that wants Your folder waits, naming the chat in the terminal.
    const made = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
      headers: auth,
      data: { title: 'Hold the folder', acceptanceCriteria: ['It holds'], areas: ['repo'] },
    });
    expect(made.ok()).toBe(true);
    const taskId = z.looseObject({ id: z.string() }).parse(await made.json()).id;
    expect((await request.post(`${daemonUrl}/tasks/${taskId}/start`, { headers: auth })).ok()).toBe(
      true,
    );
    await expect
      .poll(async () =>
        WorkstreamNotices.parse(
          await (
            await request.get(`${daemonUrl}/workstreams?active=true`, {
              headers: auth,
              maxRetries: 2,
            })
          ).json(),
        )
          .filter((w) => w.projectId === projectId)
          .flatMap((w) => (w.notice?.key === 'folder-hold' ? [w.notice.line] : [])),
      )
      .toEqual([expect.stringContaining('in your terminal')]);

    // Hand Back asks first, then gives the chat back with its notice.
    await banner.getByRole('button', { name: 'Hand Back' }).click();
    const question = page.getByRole('dialog', { name: 'Hand Back' });
    await expect(question.getByText('Is Claude Code closed in your terminal?')).toBeVisible();
    await question.getByRole('button', { name: 'Hand Back' }).click();
    await expect(banner).toHaveCount(0);
    await expect(page.getByText("aren't shown here")).toBeVisible();

    // The task has the folder now; once it ends, the held message runs.
    const streams = Workstreams.parse(
      await (
        await request.get(`${daemonUrl}/workstreams?active=true`, { headers: auth, maxRetries: 2 })
      ).json(),
    ).filter((w) => w.projectId === projectId);
    for (const stream of streams)
      await request.post(`${daemonUrl}/workstreams/${stream.id}/cancel`, { headers: auth });
    await expect(page.getByText('Back from the terminal.')).toBeVisible();
    await scan(page, [1280], 'a chat handed back');
  } finally {
    await setting('terminal');
  }
});

test('New Plan: a dropped file and a message fill the panel, a pinned row survives a round, Accept writes the Board, Remove Draft Goal takes it back, and a plain session grows a plan by Show Plan Tasks or by proposing', async ({
  page,
  request,
}) => {
  // Seven plan rounds against the real daemon take 1.4 to 2 minutes on CI's webkit shard, at the default limit.
  test.setTimeout(300_000);
  const projectId = await createProject(request, 'sessions-plan', [
    { name: 'repo', globs: ['**'], role: 'page', route: '/people' },
  ]);
  const titlesWithIds = async (): Promise<z.infer<typeof Tasks>> =>
    Tasks.parse(
      await (
        await request.get(`${daemonUrl}/projects/${projectId}/tasks`, {
          headers: auth,
          maxRetries: 2,
        })
      ).json(),
    );
  const titles = async (): Promise<string[]> => (await titlesWithIds()).map((t) => t.title);
  await claudeIsInstalled(page);
  await page.addInitScript((id) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
    window.localStorage.setItem('mantine-color-scheme-value', 'dark');
  }, projectId);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Sessions opened with no session in the address writes the one it shows there, so turning that session's Plan
  // on keeps it on screen instead of moving to the next session without a Plan.
  await page.goto('/sessions');
  await expect(page).toHaveURL(/\/sessions\?(chat|fresh)=/);

  // ⌘⇧N from the Board opens a new session with its Plan open in the rail's project, its empty panel a drop zone;
  // then the title's switcher's New Session opens that same fresh tab as a plain one, with no Plan Tasks toggle on
  // screen and three starters under the composer.
  await page.goto('/board');
  await expect(page.getByRole('button', { name: /^Project: sessions-plan/ })).toBeVisible();
  await page.keyboard.press('Meta+Shift+n');
  await expect(page).toHaveURL(/\/sessions\?fresh=/);
  const panel = page.getByRole('complementary', { name: 'Plan Tasks' });
  await expect(panel.getByText('Drop a document, mock-up or screenshot here')).toBeVisible();
  await page.getByRole('button', { name: 'Switch session' }).click();
  await page.getByRole('menuitem', { name: 'New Session' }).click();
  await expect(page.getByRole('button', { name: 'Switch session' })).toContainText('New Session');
  await expect(page.getByRole('heading', { name: 'What are we working on?' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Plan Tasks', exact: true, pressed: false }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Plan from a Document/ })).toBeVisible();
  await expect(panel).toHaveCount(0);

  // Plan from a Document is explicit: it turns Planning on, makes the session with its plan and opens the panel
  // showing the files. Any file whose bytes are text is taken, whatever its name; a binary is refused in the
  // daemon's words.
  await page.getByLabel('Choose documents').setInputFiles([
    {
      name: 'notes.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# Notes\nMake the cards denser\n'),
    },
    { name: 'scores.csv', mimeType: 'text/csv', buffer: Buffer.from('card,density\nboard,high\n') },
    {
      name: 'blob.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from([0x62, 0x6c, 0x00, 0x62, 0xff]),
    },
  ]);
  await expect(
    page.getByText("blob.bin can't be added: drop a text file, PDF, image, .docx or .pptx"),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/sessions\?chat=/);
  await expect(panel.getByText('notes.md')).toBeVisible();
  await sendLine(page, 'Make the cards denser. Thin out the scrollbars');
  await expect(page.getByText('I have notes.md.')).toBeVisible();
  await expect(page.getByText('I have scores.csv.')).toBeVisible();
  await expect(panel.getByText('Heard So Far')).toBeVisible();
  await expect(panel.getByText('scores.csv')).toBeVisible();

  // "propose it": the scripted plan fills the panel, with no Propose press.
  await sendLine(page, 'propose it');
  await expect(panel.getByText('Board polish')).toBeVisible();
  // A first proposal has no summary line: the list under the head says it all.
  await expect(panel.getByRole('group', { name: 'Summary' })).toHaveCount(0);
  await expectAccessible(page, 'the plan beside the conversation');

  // ↑/↓ move between rows and Enter opens one in place.
  const rows = panel
    .getByRole('list', { name: 'Plan rows' })
    .locator('button[data-shape-row][aria-expanded="false"]');
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('region', { name: 'Board polish details' })).toBeVisible();

  // Pin a task by editing its title; the next round leaves it as it is. A row's Edit and ⋯ are in the
  // opened row.
  await panel.getByRole('button', { name: 'Drop the Abandon strip', exact: true }).click();
  await panel.getByRole('button', { name: 'Edit Drop the Abandon strip' }).click();
  const edit = panel.getByRole('form', { name: 'Edit row' });
  await edit.getByRole('textbox', { name: 'Title' }).fill('Drop the Abandon strip, keep Retry');
  await edit.getByRole('button', { name: 'Save' }).click();
  const pinned = panel
    .getByRole('list', { name: 'Plan rows' })
    .getByText('Drop the Abandon strip, keep Retry');
  await expect(pinned).toBeVisible();
  await sendLine(page, 'propose it again');
  await expect(panel.getByRole('status', { name: 'Round summary' })).toHaveText(/^Round 2:/);
  await expect(pinned).toBeVisible();
  await expect(panel.getByText('Drop the Abandon strip', { exact: true })).toHaveCount(0);

  // ⋯'s Review section: Plan Review puts a finding on its row and Find Open Questions a question; Accept only warns.
  // A press says it is running in a line under the head, which moves every row down while it shows and back
  // when its turn ends. A click sent while the rows move lands off its row, so a row is clicked once the
  // press's note is on it and the line has gone.
  const noteLanded = async (title: string): Promise<void> => {
    const row = panel
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: title, exact: true }) })
      .last();
    await expect(row.getByRole('img', { name: /^\d+ notes?$/ }).first()).toBeVisible();
    await expect(panel.getByRole('status', { name: 'Review' })).toHaveCount(0);
  };
  await panel.getByRole('button', { name: 'More Plan actions' }).click();
  await page.getByRole('menuitem', { name: 'Plan Review' }).click();
  await noteLanded('Board polish');
  await panel.getByRole('button', { name: 'Board polish', exact: true }).click();
  await expect(panel.getByText('The scope is wider than one pull request.').first()).toBeVisible();
  await panel.getByRole('button', { name: 'More Plan actions' }).click();
  await page.getByRole('menuitem', { name: 'Find Open Questions' }).click();
  await noteLanded('Compact card density');
  await panel.getByRole('button', { name: 'Compact card density', exact: true }).click();
  await expect(panel.getByText('Which screen does this change first?').first()).toBeVisible();

  // An account with no Figma: a mock-up says so in place of Open in Figma, with the way to connect. The fake
  // adapter never reads connectors, so the daemon's own answer is only a maybe; this one is a no.
  const accountId = z
    .array(z.looseObject({ id: z.string(), accountId: z.string() }))
    .parse(
      await (await request.get(`${daemonUrl}/projects`, { headers: auth, maxRetries: 2 })).json(),
    )
    .find((p) => p.id === projectId)?.accountId;
  const figmaSignIns = `${daemonUrl}/settings/sign-ins/figma`;
  await page.route(figmaSignIns, async (route) => {
    const response = await route.fetch({ maxRetries: 2 });
    const none = { via: 'none', signedIn: null, note: null, unchecked: false, serverKey: null };
    await route.fulfill({
      response,
      json: { rows: [{ accountId, accountLabel: 'Claude', ...none }] },
    });
  });

  // A mock-up the session drew is approved from its row.
  await sendLine(page, 'mock it up');
  await expect(page.getByText('Here is a mock-up.', { exact: true })).toBeVisible();
  await expect(panel.getByText("Figma isn't connected to this project's account")).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Connect Figma' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Open in Figma/ })).toHaveCount(0);
  // Back in the window after connecting, the sign-ins are read again and the button returns.
  await page.unroute(figmaSignIns);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(panel.getByRole('button', { name: /^Open in Figma/ })).toBeVisible();
  await panel.getByRole('button', { name: /^Approve mock-up/ }).click();
  await expect(panel.getByRole('button', { name: /^Remove approval of mock-up/ })).toBeVisible();
  // Ask for Changes puts a draft naming the task in the composer and sends nothing.
  await panel.getByRole('button', { name: /^Ask for changes to mock-up/ }).click();
  const composer = page.getByRole('textbox', { name: 'Message' });
  await expect(composer).toHaveValue(/^Change the mock-up for ".+": $/);
  await expect(composer).toBeFocused();
  await composer.fill('');

  // The mock-up goes to Figma and back: Open in Figma has the agent send it and the row gains a Figma menu;
  // its Bring Back from Figma files what the frame holds as a second version, its asset link inlined.
  await panel.getByRole('button', { name: /^Open in Figma/ }).click();
  await expect(page.getByText('Sent to Figma.', { exact: true })).toBeVisible();
  // The send opens its frame; this daemon writes the address down instead of opening a browser.
  expect(readFileSync(join(E2E_DATA, 'figma-open.log'), 'utf8')).toContain(
    'https://www.figma.com/design/rvZrpBrtjeoBiCCBo5cyce',
  );
  await panel.getByRole('button', { name: /^Figma actions for mock-up/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Open Frame in Figma' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Bring Back from Figma' }).click();
  await expect(page.getByText('Brought back from Figma.', { exact: true })).toBeVisible();
  // The approval moves to what came back: version 2 is the design target, with nothing left to approve on it.
  await expect(panel.getByRole('button', { name: /^Remove approval of mock-up/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Approve mock-up/ })).toHaveCount(0);
  // Only the newest version is drawn with its buttons; the first one folds behind Earlier Versions, where it
  // can be approved again.
  const versions = panel.locator('iframe[title^="Mockup"]');
  await expect(panel.getByText('Mock-up · Version 2', { exact: true })).toBeVisible();
  await expect(versions).toHaveCount(1);
  await expect(versions.nth(0).contentFrame().getByText('Dense board, from Figma')).toBeVisible();
  await expect(
    versions.nth(0).contentFrame().locator('img[src^="data:image/svg+xml;base64,"]'),
  ).toHaveCount(1);
  await expect(panel.getByText('Version 1 Approved', { exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Earlier Versions (1)' }).click();
  await expect(versions).toHaveCount(2);
  await expect(panel.getByRole('button', { name: /^Approve version 1 of mock-up/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Figma actions for mock-up/ })).toHaveCount(1);
  await panel.getByRole('button', { name: 'Hide Earlier Versions' }).click();

  // A mock-up the builder drops is pinned to the task it shows: it draws as a picture with its file's name, and
  // the Mock-ups switch lists every mock-up of the plan as cards, newest version of each, which open full size.
  await expect(panel.getByRole('radio', { name: /^Mock-ups/ })).toHaveCount(1);
  await page.locator('input[type=file]').setInputFiles({
    name: 'density.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await sendLine(page, 'pin the picture');
  await expect(page.getByText('Pinned the picture.', { exact: true })).toBeVisible();
  await expect(panel.getByText('from density.png')).toBeVisible();
  await expect(panel.locator('img[alt^="Mockup"]')).toHaveCount(1);
  // Approving the picture moves the design target to it (one approved per key), and the grid shows it.
  await panel.getByRole('button', { name: /^Approve mock-up/ }).click();
  await expect(panel.getByRole('button', { name: /^Remove approval of mock-up/ })).toBeVisible();
  await panel.getByText(/^Mock-ups · \d/).click();
  const cards = panel.getByRole('button', { name: /^Open mock-up full size/ });
  await expect(cards).toHaveCount(1);
  await expect(panel.getByText('from density.png')).toBeVisible();
  await expect(panel.getByText('Approved', { exact: true })).toBeVisible();
  await cards.first().click();
  await expect(page.getByRole('dialog').locator('img[alt^="Mockup"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await panel.getByText('List', { exact: true }).click();
  // The picture goes to Figma as the drawn one did: its menu, the second on the row, then links its frame.
  const figmaMenus = panel.getByRole('button', { name: /^Figma actions for mock-up/ });
  await expect(figmaMenus).toHaveCount(2);
  await figmaMenus.last().click();
  await page.getByRole('menuitem', { name: 'Open in Figma' }).click();
  await expect(page.getByText('Sent to Figma.', { exact: true })).toHaveCount(2);
  await figmaMenus.last().click();
  await expect(page.getByRole('menuitem', { name: 'Open Frame in Figma' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Design Review reads each task that has a mock-up and a page area, here the approved picture; with no
  // browser in this daemon the app's pages are missing, the review still runs, and its finding lands on the row.
  await panel.getByRole('button', { name: 'More Plan actions' }).click();
  await page.getByRole('menuitem', { name: 'Design Review' }).click();
  await panel.getByRole('button', { name: 'Board polish', exact: true }).click();
  await expect(
    panel.getByText('The mock-up in density.png leaves out the empty state.').first(),
  ).toBeVisible();
  // Approving the drawn mock-up again moves the design target back to it (the task's lane reads it below).
  await expect(panel.getByRole('status', { name: 'Review' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Compact card density', exact: true }).click();
  await panel.getByRole('button', { name: /^Approve mock-up/ }).click();
  await expect(panel.getByRole('button', { name: /^Remove approval of mock-up/ })).toBeVisible();

  // In the full-size viewer ← and → step from inside a mock-up too, and a text field keeps its own. A second
  // page under the installed window's own CSP, which a mock-up's frame inherits: the one script allowed there
  // is 10db's, never the mock-up's.
  await sendLine(page, 'mock a search box');
  await expect(page.getByText('Here is a search box.', { exact: true })).toBeVisible();
  const shell = await page.context().newPage();
  await claudeIsInstalled(shell);
  await shell.setViewportSize({ width: 1440, height: 900 });
  await shell.route(
    (url) => url.pathname === '/sessions',
    async (route) => {
      const response = await route.fetch({ maxRetries: 2 });
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': WINDOW_CSP },
      });
    },
  );
  await shell.goto(page.url());
  const shellPanel = shell.getByRole('complementary', { name: 'Plan Tasks' });
  await shellPanel.getByText(/^Mock-ups · \d/).click();
  const shellCards = shellPanel.getByRole('button', { name: /^Open mock-up full size/ });
  await expect(shellCards).toHaveCount(2);
  await shellCards.first().click();
  const dense = shell.getByRole('dialog', { name: 'Mock-up: Compact card density' });
  const thin = shell.getByRole('dialog', { name: 'Mock-up: Thin scrollbars' });
  const drawn = shell.getByRole('dialog').frameLocator('iframe[title^="Mockup"]');
  await drawn.getByText('Dense board, from Figma').click();
  await shell.keyboard.press('ArrowRight');
  await expect(thin).toBeVisible();
  const field = drawn.getByRole('textbox', { name: 'Search cards' });
  await field.click();
  await shell.keyboard.type('ac');
  await shell.keyboard.press('ArrowLeft');
  await shell.keyboard.type('b');
  await expect(field).toHaveValue('abc');
  await expect(thin).toBeVisible();
  await drawn.getByRole('heading', { name: 'Find a card' }).click();
  await shell.keyboard.press('ArrowLeft');
  await expect(dense).toBeVisible();
  // The step removed the frame that held focus: the keys still reach the viewer.
  await shell.keyboard.press('ArrowRight');
  await expect(thin).toBeVisible();
  await shell.close();

  // The run preview is folded; opened it draws only the lanes that have a task, and with one lane no
  // critical path, which would only repeat it.
  await panel.getByRole('button', { name: 'How it would run' }).click();
  await expect(panel.getByText('Critical path:')).toHaveCount(0);
  await expect(panel.getByText('Lane 2')).toHaveCount(0);
  await expect(
    panel
      .getByRole('region', { name: 'How it would run' })
      .getByText('Compact card density', { exact: true }),
  ).toBeVisible();

  // Accept lists the rows, counts what Accept and Start would start, and Accept alone writes the ticked
  // ones to the Board without starting them.
  const before = (await titles()).length;
  await panel.getByRole('button', { name: 'Accept', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Accept Plan' });
  await expect(
    dialog.getByRole('status').filter({ hasText: /start now|wait for a lane/ }),
  ).toBeVisible();
  // Before confirming, Accept says where the new tasks will work and how they land, from the project's settings.
  await expect(dialog.getByRole('status', { name: 'Where this work runs' })).toHaveText(
    'These tasks run in Your Folder, one at a time, and land as commits on the branch you have out.',
  );
  // The mock-up's sandboxed frame runs no script, so a scan can't reach into it.
  await expectAccessible(page, 'accept', ['iframe']);
  await dialog.getByRole('button', { name: 'Accept', exact: true }).click();
  // An Accept that makes a goal says so and offers its page, rather than closing with no word.
  await expect(
    dialog.getByText('Board polish is a goal now, with 2 tasks.', { exact: false }),
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Open Goal' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByText('On the Board · 2 ready', { exact: true })).toHaveCount(1);
  await expect(panel.getByText('On the Board · Ready', { exact: true })).toHaveCount(2);
  await expect(panel.getByText('Accepted · in Knowledge')).toHaveCount(1);
  const accepted = await titles();
  expect(accepted).toHaveLength(before + 4);
  expect(accepted).toEqual(
    expect.arrayContaining([
      'Compact card density',
      'Thin scrollbars',
      'Drop the Abandon strip, keep Retry',
    ]),
  );

  // The approved mock-up reaches its task: the drawer's Plan context shows it.
  const densityId = (await titlesWithIds()).find((t) => t.title === 'Compact card density')?.id;
  expect(densityId).toBeDefined();
  const taskPage = await page.context().newPage();
  await taskPage.addInitScript((id) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
  }, projectId);
  await taskPage.goto(`/board?task=${densityId ?? ''}`);
  // The task's size line is read after the drawer is drawn and comes in above Plan context, moving it from
  // under a click made before.
  await expect(taskPage.getByText(/^Sized [A-Z]+ /)).toBeVisible();
  await taskPage.getByRole('button', { name: /Plan context/ }).click();
  await expect(taskPage.getByText('Approved mock-up · density')).toBeVisible();
  // The task gets the design as edited in Figma, not the one first approved.
  await expect(
    taskPage.frameLocator('iframe[title^="Mockup"]').getByText('Dense board, from Figma'),
  ).toBeVisible();

  // The goal is under Goals in the sidebar, saying how to begin; its page offers the start, and a task
  // opened from it names its goal.
  await taskPage.getByRole('link', { name: 'Goals', exact: true }).click();
  const goalsTable = taskPage.getByRole('table', { name: 'Open goals' });
  await expect(
    goalsTable.getByRole('row', { name: /Board polish/ }).getByText('2 of 2 ready to start'),
  ).toBeVisible();
  await taskPage.getByRole('link', { name: 'Board polish' }).click();
  const nextStep = taskPage.getByRole('region', { name: 'Next step' });
  await expect(nextStep).toContainText('Nothing has run yet. All 2 tasks are ready.');
  await expect(nextStep.getByRole('button', { name: 'Start 2 Ready Tasks' })).toBeVisible();
  await expectAccessible(taskPage, 'a goal page');
  // Discuss opens a new session that starts from the goal: its first message names the goal, by its id too.
  await taskPage.getByRole('button', { name: 'Discuss', exact: true }).click();
  await expect(taskPage).toHaveURL(/\/sessions\?chat=/);
  await expect(
    taskPage.getByRole('article', { name: 'You' }).getByText(/Let's talk about this goal \(gol_/),
  ).toBeVisible();
  await taskPage.goBack();
  await expect(taskPage.getByRole('region', { name: 'Next step' })).toBeVisible();
  // Edit Goal turns the About card into a form; Save returns to the card with the new words.
  await taskPage.getByRole('button', { name: 'Edit Goal' }).click();
  const editForm = taskPage.getByRole('form', { name: 'Edit Goal' });
  await editForm.getByLabel('Objective').fill('Make the Board calmer to scan.');
  await editForm.getByRole('button', { name: 'Add Criterion' }).click();
  await editForm
    .getByLabel(/^Criterion \d+$/)
    .last()
    .fill('The owner has looked it over');
  await editForm.getByRole('button', { name: 'Save' }).click();
  const about = taskPage.getByRole('region', { name: 'About This Goal' });
  await expect(about).toContainText('Make the Board calmer to scan.');
  await expect(taskPage.getByRole('region', { name: 'Done When' })).toContainText(
    'The owner has looked it over',
  );
  await taskPage.getByRole('link', { name: 'Thin scrollbars' }).click();
  await expect(
    taskPage.getByRole('dialog').getByRole('link', { name: 'Board polish' }),
  ).toBeVisible();
  await taskPage.close();

  // Remove Draft Goal takes the goal and its tasks back, and the goal is proposed again.
  const polish = panel.locator('button[data-shape-row]', { hasText: /^Board polish$/ });
  if ((await polish.getAttribute('aria-expanded')) !== 'true') await polish.click();
  await panel.getByRole('button', { name: 'Actions for Board polish' }).click();
  await page.getByRole('menuitem', { name: 'Remove Draft Goal' }).click();
  await page
    .getByRole('dialog', { name: 'Remove Draft Goal' })
    .getByRole('button', { name: 'Remove Draft Goal' })
    .click();
  await expect(panel.getByText('On the Board · Ready', { exact: true })).toHaveCount(2);
  await expect(panel.getByText('On the Board · 2 ready', { exact: true })).toHaveCount(0);
  expect(await titles()).toHaveLength(before + 2);

  // Accept, then Undo Accept: the goal and its two tasks go, the goal is proposed again, and the loose rows
  // stay on the Board because they were the earlier Accept's.
  const goalRow = panel.getByRole('listitem').filter({ hasText: 'Board polish' });
  const goalTitles = async (): Promise<string> =>
    JSON.stringify(
      await (
        await request.get(`${daemonUrl}/projects/${projectId}/goals`, {
          headers: auth,
          maxRetries: 2,
        })
      ).json(),
    );
  await panel.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(
    dialog.getByRole('status').filter({ hasText: /start now|wait for a lane/ }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Accept', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  await expect(goalRow.getByText('On the Board · 2 ready', { exact: true })).toBeVisible();
  expect(await goalTitles()).toContain('Board polish');
  await panel.getByRole('button', { name: 'More Plan actions' }).click();
  await page.getByRole('menuitem', { name: 'Undo Accept' }).click();
  const undo = page.getByRole('dialog', { name: 'Undo Accept' });
  await expect(undo.getByText(/1 goal, 2 tasks/)).toBeVisible();
  await undo.getByRole('button', { name: 'Undo Accept' }).click();
  await expect(undo).toBeHidden();
  await expect(goalRow.getByText(/On the Board/)).toHaveCount(0);
  await expect(goalRow.getByRole('link', { name: 'Open Goal' })).toHaveCount(0);
  await expect(panel.getByText('On the Board · Ready', { exact: true })).toHaveCount(2);
  expect(await goalTitles()).not.toContain('Board polish');
  expect(await titles()).toHaveLength(before + 2);

  // Accept and Start: the confirm counts what starts, and the goal's tasks get runs.
  await panel.getByRole('button', { name: 'Accept', exact: true }).click();
  const startDialog = page.getByRole('dialog', { name: 'Accept Plan' });
  await expect(
    startDialog.getByRole('status').filter({ hasText: /start now|wait for a lane/ }),
  ).toBeVisible();
  await expect(startDialog.getByRole('button', { name: 'Accept and Start' })).toBeVisible();
  await startDialog.getByRole('button', { name: 'Accept and Start' }).click();
  await expect(
    startDialog.getByText(/is a goal now, with 2 tasks\. \d+ tasks? started/),
  ).toBeVisible();
  await startDialog.getByRole('button', { name: 'Done' }).click();
  await expect(startDialog).toBeHidden();
  await expect(goalRow.getByText(/On the Board/)).toHaveText(
    /queued|running|needs you|in review|done/i,
  );

  // The goal's tasks have runs now, so Undo Accept is disabled and says why.
  await panel.getByRole('button', { name: 'More Plan actions' }).click();
  const undoItem = page.getByRole('menuitem', { name: /Undo Accept/ });
  await expect(undoItem).toBeDisabled();
  await expect(undoItem).toContainText('has started; cancel its run first');

  await page.keyboard.press('Escape');

  // Under the side-by-side width the panel is a drawer, which Close Plan Tasks closes and the strip's toggle
  // reopens.
  await page.setViewportSize({ width: 760, height: 900 });
  const drawer = page.getByRole('dialog', { name: 'Plan Tasks' });
  await expect(drawer).toBeVisible();
  await expectAccessible(page, 'the plan as a drawer', ['iframe']);
  await drawer.getByRole('button', { name: 'Close Plan Tasks' }).first().click();
  await expect(drawer).toBeHidden();
  await page.getByRole('button', { name: 'Plan Tasks', exact: true }).click();
  await expect(drawer).toBeVisible();

  // A reload reopens the session with its panel open.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(
    page.getByRole('complementary', { name: 'Plan Tasks' }).getByText('Board polish'),
  ).toBeVisible();

  // A draft linked to a Linear issue: Accept puts the issue's id on its card, and the same issue stated again
  // is skipped, its row pointing at the existing card, so the Board holds one AMP-1.
  const amp = async (): Promise<number> =>
    z
      .array(z.looseObject({ external: z.looseObject({ id: z.string() }).nullish() }))
      .parse(
        await (
          await request.get(`${daemonUrl}/projects/${projectId}/tasks`, {
            headers: auth,
            maxRetries: 2,
          })
        ).json(),
      )
      .filter((t) => t.external?.id === 'AMP-1').length;
  const planPanel = page.getByRole('complementary', { name: 'Plan Tasks' });
  await sendLine(page, 'import AMP-1 from linear');
  const planRows = planPanel.getByRole('list', { name: 'Plan rows' });
  await expect(planRows.getByText('Show the Linear id on a card')).toBeVisible();
  // The drafted task names its issue in the row's chip.
  await expect(planRows.getByText('AMP-1', { exact: true })).toBeVisible();
  await planPanel.getByRole('button', { name: 'Accept', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Accept Plan' })
    .getByRole('button', { name: 'Accept', exact: true })
    .click();
  await expect(planPanel.getByText('On the Board · Ready', { exact: true })).toHaveCount(3);
  expect(await amp()).toBe(1);
  const linkPage = await page.context().newPage();
  await linkPage.addInitScript((id) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
  }, projectId);
  await linkPage.goto('/board');
  await expect(linkPage.getByRole('link', { name: 'AMP-1' })).toBeVisible();
  await linkPage.close();
  await sendLine(page, 'import AMP-1 from linear again');
  await planPanel.getByRole('button', { name: 'Accept', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Accept Plan' })
    .getByRole('button', { name: 'Accept', exact: true })
    .click();
  await expect(planPanel.getByText('Already on the Board')).toBeVisible();
  expect(await amp()).toBe(1);

  // A plain session has no plan until Show Plan Tasks or a proposal makes one. ⌘T opens a fresh tab in the project.
  // Archive returns once the screen has left the session; where it falls depends on what earlier specs left open.
  const archive = async (): Promise<void> => {
    const was = page.url();
    await page.getByRole('button', { name: 'More session actions' }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await expect(page).not.toHaveURL(was);
  };
  // Archive may land on the project's fresh tab, which ⌘T opens again, so the wait is for a fresh tab.
  const newTab = async (): Promise<void> => {
    await expect(async () => {
      await page.keyboard.press('Meta+t');
      await expect(page).toHaveURL(/\/sessions\?fresh=/, { timeout: 2000 });
    }).toPass();
  };
  const chatId = (): string => new URL(page.url()).searchParams.get('chat') ?? '';
  const plan = async (): Promise<string | null | undefined> =>
    z
      .array(z.looseObject({ id: z.string(), planId: z.string().nullable() }))
      .parse(
        await (
          await request.get(`${daemonUrl}/chats?open=1`, { headers: auth, maxRetries: 2 })
        ).json(),
      )
      .find((chat) => chat.id === chatId())?.planId;
  // The runs the start made are cancelled, so a later spec finds no running lane.
  const goalTasks = new Set(
    (await titlesWithIds())
      .filter((t) => ['Compact card density', 'Thin scrollbars'].includes(t.title))
      .map((t) => t.id),
  );
  const activeOfGoal = async (): Promise<z.infer<typeof Workstreams>> =>
    Workstreams.parse(
      await (
        await request.get(`${daemonUrl}/workstreams?active=true`, { headers: auth, maxRetries: 2 })
      ).json(),
    ).filter((w) => w.projectId === projectId && goalTasks.has(String(w['taskId'])));
  for (const stream of await activeOfGoal())
    await request.post(`${daemonUrl}/workstreams/${stream.id}/cancel`, { headers: auth });
  await expect.poll(async () => (await activeOfGoal()).length).toBe(0);
  await archive();
  await newTab();
  await sendLine(page, 'Make the cards denser');
  await expect(page.getByText('Noted 1 thing.', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/sessions\?chat=/);
  expect(await plan()).toBeNull();
  await expect(page.getByRole('complementary', { name: 'Plan Tasks' })).toHaveCount(0);

  // A picture put into a plain session stays a picture on the message: it makes no plan and opens no panel.
  await composerFiles(page).setInputFiles({
    name: 'shot.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await expect(page.getByText('shot.png').first()).toBeVisible();
  expect(await plan()).toBeNull();
  await expect(page.getByRole('complementary', { name: 'Plan Tasks' })).toHaveCount(0);

  // Show Plan Tasks opens the empty panel; a file dropped on the warm session is read from the folder opened at
  // start.
  // ⇧Tab in the composer is the Planning switch: on opens the panel and asks what it should cover, off hides it
  // (the plan is kept), on again shows it.
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Plan Tasks', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByPlaceholder('What should this plan cover?')).toBeVisible();
  const plain = page.getByRole('complementary', { name: 'Plan Tasks' });
  await expect(plain).toBeVisible();
  await message.press('Shift+Tab');
  await expect(plain).toHaveCount(0);
  await message.press('Shift+Tab');
  await expect(plain).toBeVisible();
  await expect(plain.getByText('Drop a document, mock-up or screenshot here')).toBeVisible();
  await expectAccessible(page, 'a plain session with Show Plan Tasks just pressed');
  await composerFiles(page).setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Notes\nMake the cards denser\n'),
  });
  await sendLine(page, 'Thin out the scrollbars');
  await expect(page.getByText(/^Noted \d+ things?\. I have notes\.md\.$/)).toBeVisible();
  await expect(plain.getByText('Heard So Far')).toBeVisible();

  // A proposal fills the panel. It is the first round, where every row is new, so none is marked New.
  await sendLine(page, 'propose it');
  await expect(plain.getByText('Board polish')).toBeVisible();
  await expect(plain.locator('[data-mark="new"]')).toHaveCount(0);

  // Second Opinion: the button opens a dialog on a Draft at once, the session writes the brief into it, Ask runs a
  // read-only reviewer on the picked account, and its card says what it found and which plan row got the finding;
  // the session is then asked to weigh it.
  await page.getByRole('button', { name: 'Second Opinion', exact: true }).click();
  const opinion = page.getByRole('dialog', { name: 'Second Opinion' });
  await expect(opinion.getByRole('textbox', { name: 'Brief' })).toHaveValue(/board polish plan/, {
    timeout: 60_000,
  });
  await opinion.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(opinion).toHaveCount(0);
  const opinionCard = page.getByTestId('second-opinion-card');
  await expect(opinionCard.getByText('The order holds, with one gap.')).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    opinionCard.getByText('Density has no check that cards stay readable.'),
  ).toBeVisible();
  await expect(opinionCard.getByText('added to Compact card density')).toBeVisible();
  // The reviewer's turn ends after its answer, and the card then says what it used.
  await expect(opinionCard.getByText('1.2K tokens · the provider reports no cost')).toBeVisible();
  // The reviewer's own conversation holds the call that gave the answer as succeeded, not cut off.
  expect(await reviewerCalls(request, projectId)).toMatchObject([
    { partial: false, call: { tool: 'finish_second_opinion', status: 'done' } },
  ]);
  await expect(page.getByText('A second opinion came back').first()).toBeVisible({
    timeout: 60_000,
  });
  // The card reads in time order: under the reply that drafted its brief and over what came after, the same
  // after a reload.
  const cardFollowsItsDraft = async (): Promise<void> => {
    await expect(async () => {
      const [draft, card, next] = await Promise.all(
        [
          page.getByText('The brief is ready.', { exact: true }),
          opinionCard,
          page.getByText('A second opinion came back', { exact: true }),
        ].map(async (part) => (await part.boundingBox())?.y ?? Number.NaN),
      );
      expect(card).toBeGreaterThan(draft ?? Number.NaN);
      expect(next).toBeGreaterThan(card ?? Number.NaN);
    }).toPass();
  };
  await cardFollowsItsDraft();
  await page.reload();
  await cardFollowsItsDraft();
  // The reviewer ran two sentences together; the full reply draws each as its own paragraph.
  await opinionCard.getByRole('button', { name: 'Read Full Reply' }).click();
  await expect(opinion.getByText('The order holds.', { exact: true })).toBeVisible();
  await expect(opinion.getByText('Nothing else moves.', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(opinion).toHaveCount(0);

  // The builder switched Planning off: the panel hides and the menu offers Show Plan Tasks.
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'Close Plan Tasks' }).click();
  await expect(plain).toHaveCount(0);
  // With the Plan closed the Sessions panel is back, and the session's row says its Plan waits for Accept.
  await expect(page.locator('[role="option"][data-state="plan_waiting"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'More session actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Show Plan Tasks' })).toBeVisible();
  await escapeMenu(page);
  // Planning on again lets the agent draft, and the panel is open for the round.
  await page.getByRole('textbox', { name: 'Message' }).press('Shift+Tab');
  await expect(plain).toBeVisible();
  await sendLine(page, 'propose it again');
  await expect(page.getByText('Here is the plan.', { exact: true })).toHaveCount(2);
  await archive();

  // A first message that proposes starts the plan with no Show Plan Tasks.
  await newTab();
  await sendLine(page, 'propose it');
  await expect(
    page.getByRole('complementary', { name: 'Plan Tasks' }).getByText('Board polish'),
  ).toBeVisible();
  await archive();

  // A file sent with a message is a chip on it, not a path in its words; the agent is given the path and can
  // read it, and the chip is still there after a reload. It has a session of its own: a plan made later over
  // the same chat would list the file.
  await newTab();
  await sendLine(page, 'Make the cards denser');
  await expect(page.getByText('Noted 1 thing.', { exact: true })).toBeVisible();
  const attach = (name: string): Promise<void> =>
    composerFiles(page).setInputFiles({
      name,
      mimeType: 'text/markdown',
      buffer: Buffer.from('# Brief\n'),
    });
  const leaveOut = (name: string) => page.getByRole('button', { name: `Leave out ${name}` });
  // Leave Out removes the file, so the message below does not carry it.
  await attach('scratch.md');
  await leaveOut('scratch.md').click();
  await expect(leaveOut('scratch.md')).toHaveCount(0);
  await attach('brief.md');
  await expect(leaveOut('brief.md')).toBeVisible();
  // What waits for a message is still there after another tab and back, in a session and in a fresh tab.
  // The row's title ends at its comma: an earlier session's title starts with the same words.
  const thisSession = sessionRow(page, /^Make the cards denser,/);
  await newTab();
  await expect(leaveOut('brief.md')).toHaveCount(0);
  await attach('later.md');
  await expect(leaveOut('later.md')).toBeVisible();
  await thisSession.click();
  await expect(leaveOut('brief.md')).toBeVisible();
  await newTab();
  await leaveOut('later.md').click();
  await expect(leaveOut('later.md')).toHaveCount(0);
  await thisSession.click();
  await expect(leaveOut('brief.md')).toBeVisible();
  await sendLine(page, 'Keep this beside the cards');
  await expect(page.getByText(/^Noted \d+ things?\. I have brief\.md\.$/)).toBeVisible();
  const sentWithFile = page
    .locator('[data-panel]')
    .filter({ hasText: 'Keep this beside the cards' });
  const sentFiles = sentWithFile.getByRole('list', { name: 'Attached files' });
  await expect(sentFiles.getByRole('listitem')).toHaveText(['brief.md']);
  // No path is shown: the message holds no slash at all.
  await expect(sentWithFile).not.toContainText('/');
  expect(await plan()).toBeNull();
  await page.reload();
  await expect(sentFiles.getByRole('listitem')).toHaveText(['brief.md']);
  await expect(sentWithFile).not.toContainText('/');
  await archive();
});

test('Radar: a question in Check files a report, its finding becomes a task that says why it exists, a try is set aside with a reason, and a topic runs on a rhythm', async ({
  page,
  request,
}) => {
  test.setTimeout(420_000);
  const projectId = await createProject(
    request,
    'sessions-radar',
    [{ name: 'repo', globs: ['**'] }],
    // A manifest naming a framework the recommendations know.
    {
      ...FILES,
      'package.json': JSON.stringify({
        name: 'sessions-radar',
        dependencies: { '@mantine/core': '9.8.0' },
      }),
    },
  );
  // A second project, for Home's picker to switch to.
  await createProject(request, 'radar-second', [{ name: 'repo', globs: ['**'] }], {
    ...FILES,
    'package.json': JSON.stringify({
      name: 'radar-second',
      dependencies: { '@mantine/core': '9.8.0' },
    }),
  });
  // The builder's own task, which the discussion's agent asks to remove once it may work: the judge's card.
  const kept = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title: 'Keep the notes', acceptanceCriteria: ['It stays'], areas: ['repo'] },
  });
  expect(kept.ok()).toBe(true);
  await claudeIsInstalled(page);
  await page.addInitScript((id) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
    window.localStorage.setItem('mantine-color-scheme-value', 'dark');
  }, projectId);
  await page.setViewportSize({ width: 1280, height: 900 });

  // The rail's Radar opens a page that asks once, with the cursor in the box; beside Check, New Topic
  // offers the templates.
  await page.goto('/board');
  await expect(page.getByRole('button', { name: /^Project: sessions-radar/ })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Sections', exact: true })
    .getByRole('link', { name: 'Radar' })
    .click();
  await expect(page).toHaveURL(/\/radar/);
  const box = page.getByRole('textbox', { name: 'What to research' });
  await expect(box).toBeFocused();
  await page.getByRole('region', { name: 'Check' }).getByRole('button', { name: 'Ideas' }).click();
  const newTopic = page.getByRole('dialog', { name: 'New Topic' });
  await expect(newTopic.getByRole('button', { name: /Claude Code releases/ })).toBeVisible();
  // Picking a recommendation closes Ideas and writes a ready check into the box, with the pinned version, and runs
  // nothing; Customize… opens the editor on the same idea.
  await newTopic.getByRole('button', { name: /^Mantine releases/ }).click();
  await expect(newTopic).toHaveCount(0);
  await expect(box).toHaveValue(
    "What's changed in Mantine since the version sessions-radar pins (9.8.0 today), and does any of it matter?",
  );
  await expect(page.getByRole('button', { name: 'Watch weekly' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await page.getByRole('button', { name: 'Customize…' }).click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
    'Mantine releases',
    { timeout: 60_000 },
  );
  // Back drops the draft and returns to Home with the box as it was: the idea's question and its toggle.
  await page.getByRole('button', { name: 'Back to Check' }).click();
  await expect(page).toHaveURL(/\/radar$/);
  // The draft the idea made is gone from the panel.
  await expect(
    page.getByRole('navigation', { name: 'Radar panel' }).getByText('Mantine releases'),
  ).toHaveCount(0);
  await expect(box).toHaveValue(
    "What's changed in Mantine since the version sessions-radar pins (9.8.0 today), and does any of it matter?",
  );
  await expect(page.getByRole('button', { name: 'Watch weekly' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  // Clearing the box drops the idea and its toggle.
  await box.fill('');
  await expect(page.getByRole('button', { name: 'Watch weekly' })).toHaveCount(0);
  await expect(page.getByText('Nothing to read yet')).toHaveCount(0);
  // The project field starts on the rail's project. A press on a row picks only that row, so picking another
  // project never quietly checks two; a row's tick adds it to the others.
  const field = page.getByRole('button', { name: 'Project to check against' });
  await expect(field).toContainText('sessions-radar');
  await field.click();
  await page.getByRole('option').filter({ hasText: 'All projects' }).click();
  await expect(field).toContainText('All projects');
  await field.click();
  await page.getByRole('option').filter({ hasText: 'sessions-radar' }).click();
  await expect(field).toContainText('sessions-radar');
  await expect(field).not.toContainText('projects');
  // New Topic and Ideas follow this picker, not the rail's project.
  await field.click();
  await page.getByRole('option').filter({ hasText: 'radar-second' }).click();
  await expect(field).toContainText('radar-second');
  await page.getByRole('region', { name: 'Check' }).getByRole('button', { name: 'Ideas' }).click();
  const forPicked = page.getByRole('dialog', { name: 'New Topic' });
  await expect(forPicked.getByRole('heading', { name: 'For radar-second' })).toBeVisible();
  await expect(forPicked.getByRole('heading', { name: 'For sessions-radar' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(forPicked).toHaveCount(0);
  await field.click();
  await page.getByRole('option').filter({ hasText: 'sessions-radar' }).click();
  await expect(field).toContainText('sessions-radar');
  // The model chip lists every connected account's models (with one account, the Sessions chip); it stays for All projects, whose run the daemon resolves to a first project and Settings › Radar's account.
  const chip = page
    .getByRole('region', { name: 'Check' })
    .getByRole('button', { name: 'Model and effort' });
  await expect(chip).toBeVisible();
  // Effort and More Models open beside the menu, not under it, and each takes a pick; the menu opens below the chip.
  await chip.click();
  await page.getByRole('menuitem', { name: /^Effort/ }).hover();
  await page.getByRole('menuitemradio', { name: 'High', exact: true }).click();
  await expect(chip).toContainText('High');
  await chip.click();
  await page.getByRole('menuitem', { name: /^More Models/ }).hover();
  await page
    .getByRole('menuitemradio', { name: /^Claude/ })
    .last()
    .click();
  // A second account folds into one row; its models are one hover away, and a pick there shows on the chip.
  const second = await request.post(`${daemonUrl}/accounts`, {
    headers: auth,
    data: { kind: 'claude_subscription', label: 'Folded Radar Account' },
  });
  expect(second.ok()).toBe(true);
  const secondId = ((await second.json()) as { account: { id: string } }).account.id;
  // The way Settings confirms a signed-in account: read what the agent reports, then record it.
  const signin = await request.get(`${daemonUrl}/accounts/${secondId}/signin`, { headers: auth });
  expect(signin.status(), await signin.text()).toBe(200);
  const seen = (await (
    await request.get(`${daemonUrl}/accounts/${secondId}/identity`, { headers: auth })
  ).json()) as { email: string | null; refusal: { seenIdentity: string | null } | null };
  const identity = seen.refusal?.seenIdentity ?? seen.email;
  expect(identity).toBeTruthy();
  expect(
    (
      await request.patch(`${daemonUrl}/accounts/${secondId}`, {
        headers: auth,
        data: { expectedIdentity: identity },
      })
    ).ok(),
  ).toBe(true);
  await page.reload();
  await chip.click();
  const folded = page.getByRole('menuitem', { name: /^Folded Radar Account/ });
  // Nothing is picked there yet, so the folded row shows no model.
  await expect(folded).toHaveAccessibleName('Folded Radar Account');
  await folded.hover();
  // The sub is labelled by its row, so the pick is the folded account's and not the flat one's.
  const pick = page
    .getByRole('menu', { name: 'Folded Radar Account' })
    .getByRole('menuitemradio')
    .filter({ hasNotText: '(default)' })
    .last();
  const picked = (await pick.innerText()).trim();
  await pick.click();
  // The chip names the pick, and the folded row, not the flat account, now carries it.
  await expect(chip).toContainText(picked);
  await chip.click();
  await expect(folded).toContainText(picked);
  await escapeMenu(page);
  // The run goes back to the account it resolves to.
  await chip.click();
  await page.getByRole('menuitemradio', { name: /\(default\)$/ }).click();
  await chip.click();
  await page.getByRole('menuitem', { name: /^Effort/ }).hover();
  await page.getByRole('menuitemradio', { name: 'Automatic' }).click();
  await field.click();
  await page.getByRole('option').filter({ hasText: 'All projects' }).click();
  await expect(chip).toBeVisible();
  await field.click();
  await page.getByRole('option').filter({ hasText: 'sessions-radar' }).click();
  await expect(chip).toBeVisible();
  await scan(page, [1280, 480], 'Radar, empty');

  // Enter is a new line, ⌘↵ submits and the page goes to the report, which shows the run and then the report.
  await box.fill('Should the lane profile list fewer entries?');
  await box.press('Meta+Enter');
  await expect(page).toHaveURL(/\/radar\/runs\/rrn_/);
  await expect(page.getByRole('heading', { name: 'Findings', exact: true })).toBeVisible({
    timeout: 60_000,
  });
  // Rows sit under a header per verdict, the filtered ones fold behind a footer, and a row opens in the drawer.
  await expect(page.getByRole('heading', { name: 'Lane profile tool list' }).first()).toBeVisible();
  const actRow = page.getByRole('button', { name: /Drop the lane profile's disallowed list/ });
  await expect(page.getByRole('region', { name: 'Act' }).getByText('· 1 · do these')).toBeVisible();
  const showFiltered = page.getByRole('button', { name: /^Show 1 filtered/ });
  await expect(showFiltered).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('region', { name: 'Filtered' })).toHaveCount(0);
  await scan(page, [1280, 480], 'a filed report');
  await showFiltered.click();
  const hideFiltered = page.getByRole('button', { name: 'Hide filtered' });
  await expect(hideFiltered).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('region', { name: 'Filtered' })).toBeVisible();
  await scan(page, [1280, 480], 'a filed report with its filtered rows open');
  await hideFiltered.click();
  await expect(page.getByRole('region', { name: 'Filtered' })).toHaveCount(0);
  await actRow.click();
  const finding = page
    .getByRole('complementary', { name: 'Finding' })
    .or(page.getByRole('dialog', { name: 'Finding' }));
  await expect(finding.getByText('Small · High confidence · Speed, Cost')).toBeVisible();
  await expect(finding.getByText('If you do it')).toBeVisible();
  await expect(finding.getByText('Primary')).toBeVisible();
  await expect(finding.getByText(/^1 of \d$/)).toBeVisible();
  // A finding is discussed where it is read: the ask box makes the discussion with the first question, the thread
  // shows under the finding, and the setup that rode the question stays hidden. Reopening the finding shows the
  // same thread, never a second chat.
  const ask = finding.getByRole('textbox', { name: 'Ask about this finding' });
  await expect(ask).toBeVisible();
  const thread = finding.getByRole('region', { name: 'Discussion' });
  await expect(thread).toHaveCount(0);
  // A model picked before the first question is the chat's starting model: no "Now on" divider says it switched.
  const askChip = finding.getByRole('button', { name: 'Model and effort' });
  await askChip.click();
  await page.getByRole('menuitem', { name: /^More Models/ }).hover();
  await page
    .getByRole('menuitemradio', { name: /^Claude/ })
    .last()
    .click();
  // The bar's filled default depends on what the work state says (a command outside the sandbox makes Your
  // Checkout the default, and the e2e daemon has no sandbox to raise one). The state read when the chat appears
  // is the one before the ask, which the bar may open on from the cache; while the refetch for the ask is held, no
  // button may be filled: a default drawn first would flip when the state arrived.
  let releaseWork = (): void => undefined;
  const workRead = new Promise<void>((resolve) => {
    releaseWork = resolve;
  });
  let workReads = 0;
  await page.route(/\/chats\/[^/?]+\/work(\?|$)/, async (route) => {
    if (route.request().method() === 'GET') {
      workReads += 1;
      if (workReads > 1) await workRead;
    }
    await route.continue();
  });
  await ask.fill('Edit from the discussion');
  await ask.press('Enter');
  await expect(thread.getByText('Edit from the discussion')).toBeVisible({ timeout: 60_000 });
  await expect(thread.getByRole('article')).toHaveCount(2, { timeout: 60_000 });
  // The agent's first change asks where the work happens, in the discussion itself: the same bar Sessions draws,
  // docked over the box. Choosing resumes the turn by itself.
  const where = finding.getByRole('group', { name: 'Where this work happens' });
  await expect(where).toBeVisible({ timeout: 60_000 });
  await expect(where.getByRole('button', { name: /^A New Branch/ })).toHaveAttribute(
    'data-variant',
    'default',
  );
  await expect(where.getByRole('button', { name: /^Your Checkout/ })).toHaveAttribute(
    'data-variant',
    'default',
  );
  releaseWork();
  await expect(where.locator('button[data-variant="filled"]')).toHaveCount(1);
  await where.getByRole('button', { name: /^Your Checkout/ }).click();
  // What the agent then asks is answered in the discussion too: its question docks where the box was.
  const waiting = finding.getByRole('region', { name: 'Waiting for your answer' });
  await expect(waiting.getByText(/Remove “Keep the notes”/)).toBeVisible({ timeout: 60_000 });
  await waiting.getByRole('button', { name: /^No/ }).click();
  await expect(thread.getByText('Wrote the discussion notes.')).toBeVisible({ timeout: 60_000 });
  await expect(where).toHaveCount(0);
  await expect(finding.getByText("Let's talk about this Radar finding")).toHaveCount(0);
  await expect(
    finding.getByRole('heading', { name: "Drop the lane profile's disallowed list" }),
  ).toBeVisible();
  await finding.getByRole('button', { name: 'Close Finding' }).click();
  await actRow.click();
  await expect(thread.getByText('Edit from the discussion')).toBeVisible();
  // Hide Discussion collapses the thread back to the ask box; Show Discussion, or typing in the box, brings back
  // the same chat with the same messages.
  await finding.getByRole('button', { name: 'Hide discussion' }).click();
  await expect(thread).toHaveCount(0);
  await expect(finding.getByRole('textbox', { name: 'Ask about this finding' })).toBeVisible();
  await finding.getByRole('button', { name: 'Show discussion' }).click();
  await expect(thread.getByText('Edit from the discussion')).toBeVisible();
  await finding.getByRole('button', { name: 'Hide discussion' }).click();
  await expect(thread).toHaveCount(0);
  await ask.fill('Still here?');
  await expect(thread.getByText('Edit from the discussion')).toBeVisible();
  await ask.fill('');
  const open = (await (
    await request.get(`${daemonUrl}/chats?open=1`, { headers: auth })
  ).json()) as {
    title: string;
  }[];
  expect(open.filter((chat) => chat.title.startsWith("Drop the lane profile's"))).toHaveLength(1);
  await expect(thread.getByText(/^Now on /)).toHaveCount(0);

  // Sessions lists the discussion with Radar's mark, and its header leads back to the finding.
  await page.goto('/sessions');
  const discussionRow = sessionRow(page, /Drop the lane profile's/);
  await expect(discussionRow.locator('[data-origin="radar_finding"]')).toBeVisible();
  await discussionRow.click();
  await expect(page.getByRole('link', { name: /Drop the lane profile's/ })).toBeVisible();
  await expect(page.getByText(/^From Radar/)).toBeVisible();
  await page.getByRole('link', { name: /Drop the lane profile's/ }).click();
  await expect(page).toHaveURL(/\/radar\/runs\/rrn_.*#finding-/);

  // Home now lists the report to read, and the panel's Home row counts it.
  await page.goto('/radar');
  const toRead = page.getByRole('region', { name: 'Reports' });
  await expect(toRead.getByText('Lane profile tool list')).toBeVisible();
  await expect(page.getByRole('heading', { name: '1 report to read', level: 1 })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Radar panel' }).getByText('1 to read'),
  ).toBeVisible();
  // A rail row's ⋯ holds what the report page's ⋯ does.
  const railRow = page
    .getByRole('navigation', { name: 'Radar panel' })
    .getByRole('link', { name: /Lane profile tool list/ });
  await railRow.hover();
  await page.getByRole('button', { name: 'Report actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Run Again' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Check This Regularly' })).toBeVisible();
  await page.keyboard.press('Escape');

  // The Inbox holds a card that opens the report, and it closes once every finding is acted on.
  await page.goto('/inbox');
  const reportCard = page.getByText('Report ready: Lane profile tool list').first();
  await expect(reportCard).toBeVisible();
  // Earlier tests in the shard leave other cards open, so the detail pane shows this one only once chosen.
  await reportCard.click();
  await page.getByRole('link', { name: 'Read Report' }).click();
  await expect(page).toHaveURL(/\/radar\/runs\/rrn_/);

  // Make a Task is one click in the finding's drawer; its bottom then says what it became, and Open Task opens
  // the task with Why This Exists.
  await actRow.click();
  // Make a Task is a split button; its menu offers only what the run proposed for this finding, already written.
  await finding.getByRole('button', { name: 'More ways to act on this finding' }).click();
  await expect(page.getByRole('menuitem', { name: 'Record a Decision' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Keep as Principle' }).click();
  const keep = page.getByRole('dialog', { name: 'Keep as Principle' });
  await expect(keep.getByRole('textbox').first()).toHaveValue(
    "A lane's prompt names only what the lane can reach.",
  );
  await keep.getByRole('button', { name: 'Cancel' }).click();
  await expect(keep).toHaveCount(0);
  await finding.getByRole('button', { name: 'Make a Task', exact: true }).click();
  await expect(finding.getByText('Task made · in sessions-radar')).toBeVisible();
  await expect(page.getByText('1 of 3 decided')).toBeVisible();
  await expect(actRow).toContainText('Task made');
  await finding.getByRole('button', { name: 'Open Task' }).click();
  await expect(page).toHaveURL(/task=tsk_/);
  const why = page.getByTestId('radar-why');
  await expect(why).toBeVisible();
  await expect(why.getByText('Lane profile tool list')).toBeVisible();
  await expect(why.getByText("Drop the lane profile's disallowed list")).toBeVisible();
  await expect(why.getByText('Lanes start with a shorter prompt.')).toBeVisible();
  await expectAccessible(page, 'the task drawer with Why This Exists');
  await page.keyboard.press('Escape');
  await expect(why).toHaveCount(0);

  // The next finding is a step away in the drawer; Not Now wants a reason, then the row says what it
  // became.
  const tryRow = page.getByRole('button', { name: /Try the new tool search flag on one lane/ });
  await finding.getByRole('button', { name: 'Next finding' }).click();
  await expect(finding.getByText('Try the new tool search flag on one lane')).toBeVisible();
  await finding.getByRole('button', { name: 'More ways to act on this finding' }).click();
  await expect(page.getByRole('menuitem', { name: 'Keep as Principle' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Record a Decision' }).click();
  const record = page.getByRole('dialog', { name: 'Record a Decision' });
  await expect(record.getByRole('textbox', { name: 'Question' })).toHaveValue(
    'Should lanes defer tool schemas?',
  );
  await expect(record.getByRole('textbox', { name: 'Choice' })).toHaveValue(
    'Try it on one lane first',
  );
  // The scope is the run's, said as a line, not a choice.
  await expect(record.getByText(/^Saved as a decision for /)).toBeVisible();
  await record.getByRole('button', { name: 'Record Decision' }).click();
  await expect(record).toHaveCount(0);
  await expect(finding.getByText('Decided · Try it on one lane first')).toBeVisible();
  await expect(page.getByText('2 of 3 decided')).toBeVisible();

  // A watch finding takes Not Now, which wants a reason; then the row says what it became.
  const watchRow = page.getByRole('button', {
    name: /Watch the next Claude Code release for prompt changes/,
  });
  await finding.getByRole('button', { name: 'Next finding' }).click();
  await finding.getByRole('button', { name: 'Not Now' }).click();
  const dialog = page.getByRole('dialog', { name: 'Not Now' });
  await dialog.getByRole('button', { name: 'Save Decision' }).click();
  await expect(dialog.getByText('Say why, so the next run knows.')).toBeVisible();
  await scanModal(page, 'Not Now');
  await dialog.getByRole('textbox', { name: 'Reason' }).fill('One lane tells us nothing yet.');
  await dialog.getByRole('textbox', { name: 'Reason' }).press('Meta+Enter');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(watchRow).toContainText('Not now');
  await expect(tryRow).toContainText('Decided');
  await expect(page.getByText('3 of 3 decided')).toBeVisible();

  // With nothing left to read the Home row's count goes, the one-off stays under its project's folder, and
  // the Inbox card is gone.
  const panel = page.getByRole('navigation', { name: 'Radar panel' });
  await expect(panel.getByText('to read')).toHaveCount(0);
  await expect(panel.getByText('Lane profile tool list')).toBeVisible();
  await page.goto('/inbox');
  // The list is drawn before its absence means anything.
  await expect(page.getByRole('radiogroup', { name: 'Inbox state' })).toBeVisible();
  await expect(page.getByText('Report ready: Lane profile')).toHaveCount(0);

  // Archive hides the one-off from the rail and Home; its URL still reads, says Archived, and Unarchive
  // brings it back.
  await page.goto('/radar');
  const reportHref = await railRow.getAttribute('href');
  expect(reportHref).toMatch(/^\/radar\/runs\/rrn_/);
  await railRow.hover();
  await page.getByRole('button', { name: 'Report actions' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(panel.getByText('Lane profile tool list')).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'Reports' }).getByText('Lane profile tool list'),
  ).toHaveCount(0);
  await page.goto(reportHref ?? '/radar');
  await expect(page.getByText('Archived', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Unarchive' }).click();
  await expect(page.getByText('Archived', { exact: true })).toHaveCount(0);
  await expect(panel.getByText('Lane profile tool list')).toBeVisible();

  // Rename is in the report's ⋯: the builder's name replaces the run's in the title and the rail.
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const renaming = page.getByRole('dialog', { name: 'Rename Report' });
  await expect(renaming.getByRole('textbox', { name: 'Report name' })).toHaveValue(
    'Lane profile tool list',
  );
  await renaming.getByRole('textbox', { name: 'Report name' }).fill('Lane prompts, trimmed');
  await renaming.getByRole('button', { name: 'Save' }).click();
  await expect(renaming).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Lane prompts, trimmed' }).first()).toBeVisible();
  await expect(panel.getByText('Lane prompts, trimmed')).toBeVisible();
  await expect(panel.getByText('Lane profile tool list')).toHaveCount(0);

  // Archiving from the report's own page leaves it for Home, which is then what shows.
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(page).toHaveURL(/\/radar$/);
  await expect(page.getByRole('region', { name: 'Check' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Lane prompts, trimmed' })).toHaveCount(0);

  // New Topic is a stepper over real inputs, saved field by field as a draft; the assistant is offered, named for
  // the account it runs on (a Claude plan here), not started.
  await page.goto('/radar');
  await panel.getByRole('button', { name: 'New Topic' }).first().click();
  await page
    .getByRole('dialog', { name: 'New Topic' })
    .getByRole('button', { name: 'Start From Scratch' })
    .click();
  await expect(page).toHaveURL(/\/radar\/topics\/rtp_/);
  await expect(page.getByRole('button', { name: 'Help Me Draft' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask Claude' })).toHaveCount(0);
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  // A step opens only when the ones before it hold.
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await name.fill('Short lane prompts');
  await name.press('Enter');
  await page
    .getByRole('textbox', { name: 'What do you want to stay on top of?' })
    .fill('Lane prompts stay short and cheap');
  // Leaving a field saves it to the draft: the daemon holds a value that only a patch could set.
  await name.focus();
  await expect
    .poll(async () => (await request.get(`${daemonUrl}/radar/topics`, { headers: auth })).text())
    .toContain('Lane prompts stay short and cheap');
  await scan(page, [1280, 480], 'New Topic');

  // Next walks When (with the options) and Where to look, the last step, which saves.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Schedule' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Options' })).toBeVisible();
  await expect(page.getByText(/Leave empty to use Radar’s cap of \d+k tokens/)).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Add Measure' }).click();
  await page.getByRole('textbox', { name: 'Measure 1' }).fill('Prompts stay under 40 lines');
  // A step behind opens from the stepper.
  await page.getByRole('button', { name: /^(\d )?When$/ }).click();
  await expect(page.getByRole('group', { name: 'Schedule' })).toBeVisible();
  await page.getByRole('button', { name: /^(\d )?Where to look$/ }).click();
  await expect(page.getByRole('textbox', { name: 'Measure 1' })).toHaveValue(
    'Prompts stay under 40 lines',
  );

  // Save Topic checks what is needed and saves; the page becomes the topic's, with its status and facts.
  await page.getByRole('button', { name: 'Save Topic' }).click();
  await expect(page.getByText('Active', { exact: true })).toBeVisible();
  await expect(page.getByText('Next run', { exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Settings' })).toBeVisible();
  await scan(page, [1280, 480], 'a topic');

  // Settings is the same form: a change waits for Save Changes, and Discard drops it.
  await page.getByRole('tab', { name: 'Settings' }).click();
  await expect(page.getByRole('region', { name: 'Options' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Short lane prompts v2');
  await expect(page.getByText('1 unsaved change')).toBeVisible();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
    'Short lane prompts',
  );
  await page.getByRole('tab', { name: 'Reports' }).click();

  // Run Now files a report that takes the topic's name, and the topic's page lists it.
  await page.getByRole('button', { name: 'Run Now' }).click();
  await expect(page).toHaveURL(/\/radar\/runs\/rrn_/);
  await expect(
    page.getByText('Nothing new this week except one release note worth watching.'),
  ).toBeVisible({
    timeout: 60_000,
  });
  // The report has its own ask box under the findings: the first question makes the report's discussion, its thread
  // shows above the box, and the setup stays hidden.
  const reportAsk = page.getByRole('textbox', { name: 'Ask about this report' });
  await expect(reportAsk).toBeVisible();
  await reportAsk.fill('Which of these matters most?');
  await reportAsk.press('Enter');
  const reportThread = page.getByRole('region', { name: 'Discussion' });
  await expect(reportThread.getByText('Which of these matters most?')).toBeVisible({
    timeout: 60_000,
  });
  await expect(reportThread.getByRole('article')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.getByText("Let's talk about this Radar report")).toHaveCount(0);
  await page.goto('/radar');
  await panel.locator('a[href^="/radar/topics/rtp_"]', { hasText: 'Short lane prompts' }).click();
  await expect(page).toHaveURL(/\/radar\/topics\/rtp_/);
  await expect(
    page.getByText('Nothing new this week except one release note worth watching.'),
  ).toBeVisible();

  // Pause stops it, and the panel marks the topic with a pause icon.
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect(panel.getByLabel('Paused')).toBeVisible();
  await page.goto('/radar');
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
  await scan(page, [1280, 480], 'Home with a topic');

  // New Topic leads with what the project's own manifest depends on; one starts a draft worded for it.
  await panel.getByRole('button', { name: 'New Topic' }).first().click();
  const recommended = page.getByRole('dialog', { name: 'New Topic' });
  await expect(recommended.getByRole('heading', { name: 'For sessions-radar' })).toBeVisible();
  await expect(
    recommended.getByText('sessions-radar pins @mantine/core 9.8.0 (package.json)'),
  ).toBeVisible();
  await recommended.getByRole('button', { name: /^Mantine releases/ }).click();
  await expect(page).toHaveURL(/\/radar\/topics\/rtp_/);
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
    'Mantine releases',
    { timeout: 60_000 },
  );
  await expect(
    page.getByText('Recommended for sessions-radar. Change anything, then save.'),
  ).toBeVisible();
  await page.getByRole('button', { name: /^(\d )?When$/ }).click();
  await expect(page.getByRole('textbox', { name: 'Release name' })).toHaveValue('@mantine/core');
  await page.getByRole('button', { name: 'Discard Draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard Draft' }).click();
  await expect(page).toHaveURL(/\/radar$/);

  // A template (Claude Code's is hidden while a recommendation stands in for it) opens a filled wizard and starts no conversation; the assistant starts it, and what it writes
  // lands in the form. The draft is discarded so nothing is scheduled.
  await panel.getByRole('button', { name: 'New Topic' }).first().click();
  await page
    .getByRole('dialog', { name: 'New Topic' })
    .getByRole('button', { name: /Codex releases/ })
    .click();
  await expect(page).toHaveURL(/\/radar\/topics\/rtp_/);
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
    'Codex releases',
    { timeout: 60_000 },
  );
  await expect(page.getByText('From the Codex releases template.')).toBeVisible();
  const chats = await (
    await request.get(`${daemonUrl}/chats?open=1`, { headers: auth, maxRetries: 2 })
  ).text();
  expect(chats).not.toContain('New Topic');
  await page.getByRole('button', { name: 'Help Me Draft' }).click();
  // Docked beside the form on a wide page, a drawer over it on a narrow one.
  await expect(
    page
      .getByRole('complementary', { name: 'Help Me Draft' })
      .or(page.getByRole('dialog', { name: 'Help Me Draft' })),
  ).toBeVisible();
  const objective = page.getByRole('textbox', { name: 'What do you want to stay on top of?' });
  // What the assistant writes is outlined for a moment.
  await expect(page.locator('[data-changed]')).toHaveCount(1, { timeout: 60_000 });
  await expect(objective).toHaveValue('Lane prompts stay short and cheap', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Close Help' }).click();
  // The starter's earlier steps hold, so the builder can jump straight to When and to the last step.
  await page.getByRole('button', { name: /^(\d )?When$/ }).click();
  await expect(page.getByRole('textbox', { name: 'Release name' })).toHaveValue('openai/codex');
  await page.getByRole('button', { name: /^(\d )?Where to look$/ }).click();
  await expect(page.getByRole('button', { name: 'Save Topic' })).toBeVisible();
  await page.getByRole('button', { name: 'Discard Draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard Draft' }).click();
  await expect(page).toHaveURL(/\/radar$/);
  // Help Me Draft in New Topic opens the wizard with the assistant already docked.
  await page.getByRole('region', { name: 'Check' }).getByRole('button', { name: 'Ideas' }).click();
  await page
    .getByRole('dialog', { name: 'New Topic' })
    .getByRole('button', { name: /Help Me Draft/ })
    .click();
  await expect(page).toHaveURL(/\/radar\/topics\/rtp_/);
  const helpPanel = page
    .getByRole('complementary', { name: 'Help Me Draft' })
    .or(page.getByRole('dialog', { name: 'Help Me Draft' }));
  await expect(helpPanel.getByRole('textbox', { name: 'Ask' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Discard Draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard Draft' }).click();
  await expect(page).toHaveURL(/\/radar$/);
  // Watch weekly on an idea: Check saves it as a topic, which the rail lists, and starts its first run.
  await page.getByRole('region', { name: 'Check' }).getByRole('button', { name: 'Ideas' }).click();
  await page
    .getByRole('dialog', { name: 'New Topic' })
    .getByRole('button', { name: /^Mantine releases/ })
    .click();
  await page.getByRole('button', { name: 'Watch weekly' }).click();
  await expect(page.getByRole('button', { name: 'Watch weekly' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page
    .getByRole('region', { name: 'Check' })
    .getByRole('button', { name: 'Check', exact: true })
    .click();
  await expect(page).toHaveURL(/\/radar\/runs\/rrn_/);
  await expect(
    page.getByRole('navigation', { name: 'Radar panel' }).getByText('Mantine releases').first(),
  ).toBeVisible();

  // Settings › Radar lists the web each account has.
  await page.goto('/settings/radar');
  await expect(page.getByRole('switch', { name: 'Radar Schedule' })).toBeVisible();
  await expect(page.getByText('Search by Account')).toBeVisible();
  await expect(
    page.getByText(/^(Web search|Live web search|No web search)$/).first(),
  ).toBeVisible();

  // Later specs read Factory across projects: the task the report made is not left running.
  const streams = Workstreams.parse(
    await (
      await request.get(`${daemonUrl}/workstreams?active=true`, { headers: auth, maxRetries: 2 })
    ).json(),
  ).filter((w) => w.projectId === projectId);
  for (const stream of streams)
    await request.post(`${daemonUrl}/workstreams/${stream.id}/cancel`, { headers: auth });
});
