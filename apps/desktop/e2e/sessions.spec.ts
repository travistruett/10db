import { expect, type Page } from '@playwright/test';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { test } from './routed-test';
import { inConversationColumn } from './conversation-column';
import { daemonUrl } from './daemon-url';
import { sendLine } from './new-plan-session';
import { expectAccessible } from './expect-accessible';
import { FILES, PICTURE, Tasks, Workstreams } from './session-fixtures';
import { sessionRow } from './session-rows';
import { auth, createProject } from './shape-project';
import { openProject, startSession } from './open-session';
import { selectProject } from './select-project';

// The chat flow: a project of its own and one chat on the real daemon (the fake adapter answers the first
// message from script-book.json's "Chat: Why does login fail after sleep?", which reads, runs a command, names
// the session, replies in markdown, and after the builder asks for the work as tasks it files a task, starts it,
// and asks to remove the builder's own task, which waits on a card), then a chat that goes to the builder's
// terminal and back. The other session flows have their own files: sessions-branch, sessions-plan and
// sessions-radar. Each test stands alone, so a worker may run them in any order.

const FIRST_LINE = 'Why does login fail after sleep?';

const OpenChats = z.array(z.looseObject({ projectId: z.string(), conversationId: z.string() }));
const SentItems = z.looseObject({
  items: z.array(
    z.looseObject({
      text: z.string().optional(),
      mentions: z.array(z.string()).optional(),
      files: z.array(z.looseObject({ name: z.string() })).optional(),
    }),
  ),
});

/** The polite region's messages, as the page recorded them from its first paint. */
function record(): void {
  const announced: string[] = [];
  Object.assign(window, { announced });
  new MutationObserver(() => {
    const said = document.querySelector('[aria-label="Sessions announcements"]')?.textContent ?? '';
    if (said !== '' && announced.at(-1) !== said) announced.push(said);
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

const sessionsBadge = (page: Page) =>
  page.getByRole('navigation').getByRole('link', { name: /^Sessions/ });

test('a chat end to end: a mention, a reply, the tasks it files, a judge’s card in the panel and the Inbox, the keys, a reload and Archive', async ({
  page,
  request,
}) => {
  // A real daemon turn is more than the default two minutes.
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
  await selectProject(page, projectId);
  await page.addInitScript(record);

  // ⌘T from the Board opens Sessions on a fresh session.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/board');
  await expect(page.getByRole('button', { name: /^Project: sessions/ })).toBeVisible();
  await page.keyboard.press('Meta+t');
  await expect(page).toHaveURL(/\/sessions\?fresh=/);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();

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
  // A running subagent is always in sight; the command behind the turn is a count.
  await expect(page.getByText('Subagent · Explore')).toBeVisible();
  await page.getByRole('button', { name: '1 in the background' }).click();
  await expect(page.getByText('pnpm exec vitest run login.test.ts')).toBeVisible();
  // The turn has ended and the subagent still runs, which the session's row says. Open reads its steps
  // beside the conversation and Close goes back; Stop ends it from there.
  await expect(sessionRow(page, /Login fails after sleep/)).toHaveAccessibleName(
    /a subagent is running/,
  );
  const openSubagent = page.getByRole('button', {
    name: 'Open subagent: Find where the token expires',
  });
  await openSubagent.click();
  const subagent = page.getByRole('dialog', { name: 'Subagent' });
  await expect(subagent.getByRole('group', { name: 'Its steps' })).toContainText('login.ts');
  await subagent.getByRole('button', { name: 'Stop' }).click();
  await expect(subagent.getByRole('status')).toContainText('stopped');
  await subagent.getByRole('button', { name: 'Close' }).click();
  await expect(openSubagent).toHaveCount(0);
  await expect(page.getByText(/Read 1 file/)).toHaveCount(0);
  // The context ring's card says what the context holds; this agent reports no split, so it says that.
  await expect(
    page.getByRole('button', {
      name: /of the context used\. Claude Code doesn’t say how much is tools/,
    }),
  ).toBeVisible();
  await reply
    .getByRole('button', { name: /^Worked/ })
    .first()
    .click();
  await expect(page.getByText(/Read 1 file/).first()).toBeVisible();
  await expect(page.getByText(/searched/i).first()).toBeVisible();
  await expectAccessible(page, 'sessions, the conversation');

  // ↑ in the empty composer recalls the sent line, and Esc puts the empty draft back.
  await composer.click();
  await composer.press('ArrowUp');
  await expect(composer).toHaveValue(/^Why does login fail after sleep\? @\S*login\.ts$/);
  await composer.press('Escape');
  await expect(composer).toHaveValue('');

  // A link asks first, in the builder's words, and Cancel leaves the page alone. The dialog's enter animation
  // moves Cancel for its first frames, so Cancel is clicked once the dialog is fully opaque. Its title blanks as
  // it closes, so the wait is for the dialog to unmount, not for a locator by its name to stop matching.
  await reply.getByRole('link', { name: 'the retry notes' }).click();
  const confirm = page.getByRole('dialog', { name: 'Open example.com in your browser?' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveCSS('opacity', '1');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // ⌘F finds a word of the reply: the bar counts the matches, Enter walks them and Esc returns to the composer.
  await page.keyboard.press('Meta+f');
  const find = page.getByRole('search', { name: 'Find in conversation' });
  await expect(find).toBeVisible();
  await find.getByRole('textbox').fill('retry');
  await expect(find.getByText(/^1 of \d+$/)).toBeVisible();
  await find.getByRole('textbox').press('Enter');
  await expect(find.getByText(/^2 of \d+$/)).toBeVisible();
  await expect(reply.getByText('const retry = once;')).toBeInViewport();
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...(CSS.highlights.get('find-active') ?? [])].map((r) =>
          r instanceof Range ? r.toString() : '',
        ),
      ),
    )
    .toEqual([expect.stringMatching(/^retry$/i)]);
  await find.getByRole('textbox').press('Escape');
  await expect(find).toHaveCount(0);
  await expect(composer).toBeFocused();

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
  // Full Access is wanted most while a card asks, so the access chip stays though the composer is gone.
  await expect(page.getByRole('button', { name: 'Access: Sandboxed' })).toBeVisible();
  // With a card waiting, the plan and the background tasks fold to their headings, so on a short narrow
  // window the card stays on screen.
  await page.setViewportSize({ width: 480, height: 600 });
  const cardBottom = async (): Promise<number> =>
    card.evaluate((el) => el.getBoundingClientRect().bottom);
  await expect.poll(cardBottom, { message: 'the card’s bottom edge' }).toBeLessThanOrEqual(600);
  await page.setViewportSize({ width: 1280, height: 900 });

  // With the tab open the card belongs to the chat: a second tab and ⌘J reach it, and the Inbox leaves it out.
  await page.keyboard.press('Meta+t');
  await expect(page).toHaveURL(/\/sessions\?fresh=/);
  await page.keyboard.press('Meta+j');
  await expect(page).toHaveURL(/\/sessions\?chat=/);
  // The started task fails on its own time. With nothing to answer, its card is a status, 10db's and not held:
  // it is in the daemon, and the Inbox opened after it leaves it out.
  const failedCards = async (): Promise<{ held: boolean; decider: unknown }[]> =>
    z
      .array(
        z.looseObject({ title: z.string(), detail: z.record(z.string(), z.unknown()).nullable() }),
      )
      .parse(await (await request.get(`${daemonUrl}/inbox?state=OPEN`, { headers: auth })).json())
      .filter((c) => c.detail?.['cardType'] === 'task_failed')
      .map((c) => ({
        held: c.detail?.['waitsUntil'] !== undefined,
        decider: c.detail?.['decider'],
      }));
  await expect
    .poll(failedCards, { message: 'the failed task’s one card, a status', timeout: 30_000 })
    .toEqual([{ held: false, decider: 'rule' }]);
  const inboxLoaded = page.waitForResponse(
    (r) => r.url().includes('/inbox') && r.request().method() === 'GET' && r.ok(),
  );
  await page.getByRole('navigation').getByRole('link', { name: 'Inbox' }).click();
  await inboxLoaded;
  await expect(page.getByRole('option', { name: /Remove “Hold the line”\?/ })).toHaveCount(0);
  await expect(page.getByRole('option', { name: /Retry login once/ })).toHaveCount(0);
  // Factory shows the failed run once, as a line of its project with Retry; its card asks nothing, so nothing in
  // Needs you is about it.
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Factory/ })
    .click();
  await expect(page.getByRole('button', { name: /Retry login once on a 401/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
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

  // Stop and Redo while a turn works sends the draft whole: its words, its @ file and its picture.
  await sendLine(page, 'Write the release note');
  await expect(page.getByText('Drafting the release note.', { exact: true })).toBeVisible();
  // A message sent while a command runs says it waits, and for what, until the agent reads it.
  await sendLine(page, 'Keep it short.');
  const waits = page.getByText(
    'Waiting for Claude Code to read it. Running now: git log --oneline',
  );
  await expect(waits).toBeVisible();
  // The agent reads both on the second message, so Stop and Redo below finds nothing unread to replace.
  await sendLine(page, 'Add the date.');
  await expect(waits).toHaveCount(0);
  await composer.click();
  await composer.pressSequentially('Match this picture @log');
  await page.getByRole('option', { name: /login\.ts/ }).click();
  await page.getByLabel('Choose files', { exact: true }).setInputFiles({
    name: 'release.png',
    mimeType: 'image/png',
    buffer: PICTURE,
  });
  await expect(page.getByRole('list', { name: 'Pictures to send' })).toContainText('release.png');
  await page.getByRole('button', { name: 'Stop and Redo' }).click();
  await expect(page.getByText('Matched the picture.', { exact: true })).toBeVisible();
  // The thread draws no picture for a chat's message, so the picture is read from the message as stored.
  const chat = OpenChats.parse(
    await (await request.get(`${daemonUrl}/chats?open=1`, { headers: auth, maxRetries: 2 })).json(),
  ).find((c) => c.projectId === projectId);
  const { items } = SentItems.parse(
    await (
      await request.get(`${daemonUrl}/conversations/${chat?.conversationId ?? ''}/items`, {
        headers: auth,
        maxRetries: 2,
      })
    ).json(),
  );
  const redone = items.find((item) => item.text?.startsWith('Match this picture'));
  expect(redone?.files?.map((file) => file.name)).toEqual(['release.png']);
  expect(redone?.mentions).toEqual(['src/login.ts']);

  // Told to make one task wait on another, the agent edits that task: its drawer says what it waits on, and the
  // Board holds no second copy.
  await sendLine(page, 'Hold the line comes after the retry.');
  await expect(page.getByText('Changed what it waits on')).toBeVisible();
  await page.getByRole('link', { name: 'Hold the line', exact: true }).click();
  await expect(page.getByRole('dialog').getByTestId('waits-on')).toContainText(
    'Retry login once on a 401',
  );
  await expect(page.getByRole('button', { name: /^Hold the line/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Sessions/ })
    .click();
  await sessionRow(page, /Login fails after sleep/).click();

  // The started task opens on the Board from its row.
  await page.getByRole('link', { name: 'Started Retry login once on a 401' }).first().click();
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

  // The ⌄ switcher, open; ⌘1, ⌘W and ⌘⇧T.
  await page.getByRole('button', { name: 'Switch session' }).click();
  await expect(page.getByRole('menuitem', { name: /Login fails after sleep/ })).toBeVisible();
  // The menu fades in over 150 ms.
  await expect(page.getByRole('menu')).toHaveCSS('opacity', '1');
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

  // Full access: the composer's chip says Sandboxed, its card turns Full Access on, a reload keeps it and the card
  // turns it off.
  await page.setViewportSize({ width: 1280, height: 900 });
  const sandboxed = page.getByRole('button', { name: 'Access: Sandboxed' });
  const fullAccess = page.getByRole('button', { name: 'Access: Full Access' });
  await sandboxed.click();
  await page.getByRole('button', { name: 'Turn On Full Access' }).click();
  await expect(fullAccess).toBeVisible();
  await page.reload();
  await fullAccess.click();
  await page.getByRole('button', { name: 'Sandbox It Again' }).click();
  await expect(sandboxed).toBeVisible();

  // Archive, from the ⋯ menu: the row is gone.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(sessionRow(page, /Login fails after sleep/)).toHaveCount(0);

  // The announcer said a reply.
  expect(saidBeforeReload.some((line) => line.startsWith('Claude Code replied:'))).toBe(true);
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
    const projectId = await openProject(page, request, 'sessions-terminal', {
      'src/login.ts': 'export const login = () => null;\n',
    });

    // A reply gives the chat an agent session to resume.
    await startSession(page, 'Move to the terminal');
    const composer = page.getByRole('textbox', { name: 'Message' });
    await expect(page.getByText('Ready for the terminal.')).toBeVisible();

    // Open in Terminal warns first; Copy the Command takes the chat and shows the banner.
    await page.getByRole('button', { name: 'More session actions' }).click();
    await page.getByRole('menuitem', { name: 'Open in Terminal' }).click();
    const popover = page.getByRole('dialog', { name: 'Open in Terminal' });
    await expect(popover.getByText(/runs outside 10db's sandbox/)).toBeVisible();
    await expect(popover.getByText('Your folder is held until you hand back.')).toBeVisible();
    await popover.getByRole('button', { name: 'Copy the Command' }).click();
    const banner = page.getByRole('region', { name: 'In Your Terminal' });
    await expect(banner).toBeVisible();
    await expect(page.getByTitle(/ · in your terminal since \d\d:\d\d$/)).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Hand Back' })).toBeFocused();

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
  } finally {
    await setting('terminal');
  }
});

test('a session nested in another: ⌥⏎ sends to one that knows the conversation, its need shows on the folded parent, and closing the parent keeps it', async ({
  page,
  request,
}) => {
  await openProject(page, request, 'sessions-nested', { 'notes.md': '# Notes\n' });
  await startSession(page, 'Plan the settings page');
  const composer = page.getByRole('textbox', { name: 'Message' });
  await expect(page.getByText('The page has three parts.')).toBeVisible();
  const parentUrl = page.url();

  // ⌥⏎ leaves the builder in the conversation: the new session is a row under it and a card where it split off.
  const parent = sessionRow(page, /^Plan the settings page/);
  const child = sessionRow(page, /^Fix the notes heading/);
  await composer.click();
  await composer.pressSequentially('Fix the notes heading');
  await composer.press('Alt+Enter');
  await expect(composer).toHaveValue('');
  await expect(child).toHaveAttribute('data-level', '1');
  expect(page.url()).toBe(parentUrl);
  await expect(
    page.getByRole('button', { name: /^Nested session Fix the notes heading, needs you/ }),
  ).toBeVisible();

  // Folded, the parent shows what its nested session needs, and ⌘J finds that session and unfolds to it.
  await expect(parent).not.toHaveAttribute('data-state', 'needs_you');
  await parent.getByTestId('fold').click();
  await expect(child).toHaveCount(0);
  await expect(parent).toHaveAttribute('data-state', 'needs_you');
  await page.keyboard.press('Meta+j');
  await expect(child).toHaveAttribute('aria-selected', 'true');
  await expect(parent).toHaveAttribute('data-fold', 'open');
  await expect(page.getByText('Knows “Plan the settings page” up to here')).toBeVisible();
  await expect(page.getByText('Changing the heading.')).toBeVisible();

  // With its parent closed it stands on its own; its title still leads up, which opens the parent again.
  await parent.click();
  await expect(page.getByText('The page has three parts.')).toBeVisible();
  await page.keyboard.press('Meta+w');
  await expect(parent).toHaveCount(0);
  await expect(child).toHaveAttribute('data-level', '0');
  await child.click();
  await page.getByRole('button', { name: 'Plan the settings page', exact: true }).click();
  await expect(parent).toHaveAttribute('aria-selected', 'true');
  await expect(child).toHaveAttribute('data-level', '1');

  // From the menu it asks what the session should know; one that knows nothing says nothing of its parent.
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'New Nested Session' }).click();
  await page.getByRole('radio', { name: 'Nothing' }).click();
  await composer.click();
  await composer.pressSequentially('Name three fonts');
  await composer.press('Enter');
  await expect(page.getByText('Inter, Söhne and Geist.')).toBeVisible();
  await expect(sessionRow(page, /^Name three fonts/)).toHaveAttribute('data-level', '1');
  await expect(page.getByText(/^Knows “/)).toHaveCount(0);

  // Words not sent yet are still there when the session they were to be nested in is closed and opened again.
  await parent.click();
  await expect(page.getByText('The page has three parts.')).toBeVisible();
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'New Nested Session' }).click();
  await composer.click();
  await composer.pressSequentially('Pick an accent color');
  await parent.click();
  await expect(page.getByText('The page has three parts.')).toBeVisible();
  await page.keyboard.press('Meta+w');
  await expect(parent).toHaveCount(0);
  await page.keyboard.press('Meta+Shift+t');
  await expect(parent).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'New Nested Session' }).click();
  await expect(composer).toHaveValue('Pick an accent color');
});
