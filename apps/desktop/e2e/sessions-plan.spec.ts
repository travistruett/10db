import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ConversationItemsPage, ConversationOwnerKind } from '@10db/contracts';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { z } from 'zod';
import { WINDOW_CSP } from '../window-csp';
import { claudeIsInstalled } from './claude-is-installed';
import { test } from './routed-test';
import { daemonUrl } from './daemon-url';
import { escapeMenu } from './escape-menu';
import { E2E_DATA } from './paths';
import { sendLine } from './new-plan-session';
import { Tasks, Workstreams } from './session-fixtures';
import { sessionRow } from './session-rows';
import { auth, createProject } from './shape-project';

// Planning in a session, on the real daemon: one flow in one project of its own, from a dropped file to
// Accept, a goal, Undo Accept and a plain session that grows a plan. It ends with no run left going. The flow is
// four stages in one serial block, each inside the default limit: a stage gets a fresh page, which reopens the
// session the stage before left, and what the daemon holds (the plan, its mock-ups, the Board) carries on.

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

/** The composer's file input; the empty panel's drop zone and the fresh tab's picker have their own. */
const composerFiles = (page: Page) => page.getByLabel('Choose files', { exact: true });

/**
 * A whole reply, in the transcript only. Assert it with toHaveCount(1): that waits out a copy that is only
 * passing, where toBeVisible fails on the second match, and still fails on a copy that stays.
 */
const replyIn = (page: Page, reply: RegExp) =>
  page
    .getByRole('group', { name: 'Messages', exact: true })
    .getByText(reply)
    .filter({ visible: true });

/** The page of a stage: the Claude Code check answered, the project and the dark scheme chosen, a desktop window. */
async function openStage(page: Page, projectId: string): Promise<void> {
  await claudeIsInstalled(page);
  await page.addInitScript((id) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
    window.localStorage.setItem('mantine-color-scheme-value', 'dark');
  }, projectId);
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** A later stage's page, opened on the session an earlier stage left, once its Plan panel is drawn. */
async function reopenSession(page: Page, projectId: string, url: string): Promise<void> {
  await openStage(page, projectId);
  await page.goto(url);
  await expect(page.getByRole('complementary', { name: 'Plan Tasks' })).toBeVisible();
}

/** What a stage reads from the daemon and does with the session tabs. */
function sessionTools(page: Page, request: APIRequestContext, projectId: string) {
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
  return { titles, titlesWithIds, archive, newTab, plan };
}

test.describe.serial('New Plan', () => {
  // The project the first stage makes, and the addresses of the sessions the stages pass on: the plan session
  // and, from the third stage on, the plain session that grows a plan.
  let projectId = '';
  let planSessionUrl = '';
  let plainSessionUrl = '';

  test('New Plan: a dropped file and a message fill the panel, a pinned row survives a round, and a mock-up is approved', async ({
    page,
    request,
  }) => {
    projectId = await createProject(request, 'sessions-plan', [
      { name: 'repo', globs: ['**'], role: 'page', route: '/people' },
    ]);
    await openStage(page, projectId);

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
      {
        name: 'scores.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('card,density\nboard,high\n'),
      },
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
    // One reply, the first message's, says the agent has the files.
    await expect(
      replyIn(page, /^Noted \d+ things?\. I have notes\.md\. I have scores\.csv\.$/),
    ).toHaveCount(1);
    await expect(panel.getByText('Heard So Far')).toBeVisible();
    await expect(panel.getByText('scores.csv')).toBeVisible();

    // "propose it": the scripted plan fills the panel, with no Propose press.
    await sendLine(page, 'propose it');
    await expect(panel.getByText('Board polish')).toBeVisible();
    // A first proposal has no summary line: the list under the head says it all.
    await expect(panel.getByRole('group', { name: 'Summary' })).toHaveCount(0);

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
    await expect(
      panel.getByText('The scope is wider than one pull request.').first(),
    ).toBeVisible();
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
    planSessionUrl = page.url();
  });

  test('New Plan: a mock-up goes to Figma and back, a picture is pinned, and a second page reads them under the window CSP', async ({
    page,
  }) => {
    await reopenSession(page, projectId, planSessionUrl);
    const panel = page.getByRole('complementary', { name: 'Plan Tasks' });

    // The mock-up goes to Figma and back: Open in Figma has the agent send it and the row gains a Figma menu;
    // its Bring Back from Figma files what the frame holds as a second version, its asset link inlined.
    // Which row is opened is the panel's own state, so a fresh page shows every row folded and the mock-up's row
    // is opened first.
    const density = panel.locator('button[data-shape-row]', { hasText: /^Compact card density$/ });
    if ((await density.getAttribute('aria-expanded')) !== 'true') await density.click();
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
    await expect(
      panel.getByRole('button', { name: /^Approve version 1 of mock-up/ }),
    ).toBeVisible();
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
  });

  test('New Plan: Accept writes the Board and a goal, Remove Draft Goal and Undo Accept take it back, Accept and Start runs it, and a plain session opens its panel', async ({
    page,
    request,
  }) => {
    await reopenSession(page, projectId, planSessionUrl);
    const panel = page.getByRole('complementary', { name: 'Plan Tasks' });
    const { titles, titlesWithIds, archive, newTab, plan } = sessionTools(page, request, projectId);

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
    await expect(taskPage.getByRole('list', { name: 'Ready' }).getByRole('listitem')).toHaveCount(
      2,
    );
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

    // A draft linked to a Linear issue: Accept links its task to the issue, and the same issue stated again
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
    await linkPage.getByText('Show the Linear id on a card', { exact: true }).first().click();
    await expect(
      linkPage.getByRole('dialog', { name: 'Task' }).getByRole('link', { name: 'AMP-1' }),
    ).toBeVisible();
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
    // The runs the start made are cancelled, so a later spec finds no running lane.
    const goalTasks = new Set(
      (await titlesWithIds())
        .filter((t) => ['Compact card density', 'Thin scrollbars'].includes(t.title))
        .map((t) => t.id),
    );
    const activeOfGoal = async (): Promise<z.infer<typeof Workstreams>> =>
      Workstreams.parse(
        await (
          await request.get(`${daemonUrl}/workstreams?active=true`, {
            headers: auth,
            maxRetries: 2,
          })
        ).json(),
      ).filter((w) => w.projectId === projectId && goalTasks.has(String(w['taskId'])));
    for (const stream of await activeOfGoal())
      await request.post(`${daemonUrl}/workstreams/${stream.id}/cancel`, { headers: auth });
    await expect.poll(async () => (await activeOfGoal()).length).toBe(0);
    await archive();
    await newTab();
    await sendLine(page, 'Make the cards denser');
    await expect(replyIn(page, /^Noted 1 thing\.$/)).toHaveCount(1);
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
    await composerFiles(page).setInputFiles({
      name: 'notes.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# Notes\nMake the cards denser\n'),
    });
    await sendLine(page, 'Thin out the scrollbars');
    await expect(replyIn(page, /^Noted \d+ things?\. I have notes\.md\.$/)).toHaveCount(1);
    await expect(plain.getByText('Heard So Far')).toBeVisible();
    plainSessionUrl = page.url();
  });

  test('New Plan: a proposal fills a plain session, Second Opinion answers, and a file sent with a message stays a chip', async ({
    page,
    request,
  }) => {
    await reopenSession(page, projectId, plainSessionUrl);
    const plain = page.getByRole('complementary', { name: 'Plan Tasks' });
    const { archive, newTab, plan } = sessionTools(page, request, projectId);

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
    await expect(replyIn(page, /^Noted 1 thing\.$/)).toHaveCount(1);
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
    await expect(replyIn(page, /^Noted \d+ things?\. I have brief\.md\.$/)).toHaveCount(1);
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
});
