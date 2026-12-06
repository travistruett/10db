import { expect } from '@playwright/test';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { test } from './routed-test';
import { daemonUrl } from './daemon-url';
import { expectAccessible } from './expect-accessible';
import { sendLine } from './new-plan-session';
import { auth, createProject } from './shape-project';
import { FILES, scan, scanModal, sessionRow, Tasks, Workstreams } from './sessions-steps';

// New Plan and Radar, apart from the chat and branch flows in sessions.spec.ts so neither file sets a shard's floor.

test('New Plan: a dropped file and a message fill the panel, a pinned row survives a round, Accept writes the Board, Remove Draft Goal takes it back, and a plain session grows a plan by Show Plan Tasks or by proposing', async ({
  page,
  request,
}) => {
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

  // ⌘⇧N from the Board opens a new session with its Plan open in the rail's project, then the title's switcher's
  // New Session opens that same fresh tab with the Plan off, and its Plan Tasks toggle opens it before the first
  // message: each has the panel open and empty.
  await page.goto('/board');
  await expect(page.getByRole('button', { name: /^Project: sessions-plan/ })).toBeVisible();
  await page.keyboard.press('Meta+Shift+n');
  await expect(page).toHaveURL(/\/sessions\?fresh=/);
  const panel = page.getByRole('complementary', { name: 'Plan Tasks' });
  await expect(panel.getByText('Talk it through, or drop a document.')).toBeVisible();
  await page.getByRole('button', { name: 'Switch session' }).click();
  await page.getByRole('menuitem', { name: 'New Session' }).click();
  await expect(page.getByRole('button', { name: 'Switch session' })).toContainText('New Session');
  await page.getByRole('button', { name: 'Plan Tasks', exact: true, pressed: false }).click();
  await expect(panel.getByText('Talk it through, or drop a document.')).toBeVisible();

  // A dropped file and a first message make the session; the reply names the file and Heard so far echoes.
  // Any file whose bytes are text is taken, whatever its name; a binary is refused in the daemon's words.
  await page.locator('input[type=file]').setInputFiles([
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
  await sendLine(page, 'Make the cards denser. Thin out the scrollbars');
  await expect(page).toHaveURL(/\/sessions\?chat=/);
  await expect(page.getByText('I have notes.md.')).toBeVisible();
  await expect(page.getByText('I have scores.csv.')).toBeVisible();
  await expect(panel.getByText('Heard So Far')).toBeVisible();
  // The echo starts with the session's own intake line, then names the dropped file.
  await expect(panel.getByText('The builder opened this session to plan')).toBeVisible();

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
  await panel.getByRole('button', { name: 'More Plan actions' }).click();
  await page.getByRole('menuitem', { name: 'Plan Review' }).click();
  await panel.getByRole('button', { name: 'Board polish', exact: true }).click();
  await expect(panel.getByText('The scope is wider than one pull request.').first()).toBeVisible();
  await panel.getByRole('button', { name: 'More Plan actions' }).click();
  await page.getByRole('menuitem', { name: 'Find Open Questions' }).click();
  await panel.getByRole('button', { name: 'Compact card density', exact: true }).click();
  await expect(panel.getByText('Which screen does this change first?').first()).toBeVisible();

  // A mock-up the session drew is approved from its row.
  await sendLine(page, 'mock it up');
  await expect(page.getByText('Here is a mock-up.', { exact: true })).toBeVisible();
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
  await panel.getByRole('button', { name: /^Figma actions for mock-up/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Open Frame in Figma' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Bring Back from Figma' }).click();
  await expect(page.getByText('Brought back from Figma.', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Approve mock-up/ })).toBeVisible();
  // Only the newest version is drawn with its buttons; the approved first one folds behind Earlier Versions,
  // which says it is the approved one while folded.
  const versions = panel.locator('iframe[title^="Mockup"]');
  await expect(panel.getByText('Mock-up · Version 2', { exact: true })).toBeVisible();
  await expect(versions).toHaveCount(1);
  await expect(versions.nth(0).contentFrame().getByText('Dense board, from Figma')).toBeVisible();
  await expect(
    versions.nth(0).contentFrame().locator('img[src^="data:image/svg+xml;base64,"]'),
  ).toHaveCount(1);
  await expect(panel.getByText('Version 1 Approved', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Earlier Versions (1)' }).click();
  await expect(versions).toHaveCount(2);
  await expect(panel.getByRole('button', { name: /^Figma actions for mock-up/ })).toHaveCount(1);
  await panel.getByRole('button', { name: 'Hide Earlier Versions' }).click();

  // Design Review reads each task that has a mock-up and a page area; with no browser in this daemon the
  // pictures are missing, the review still runs, and its finding lands on the row.
  await panel.getByRole('button', { name: 'More Plan actions' }).click();
  await page.getByRole('menuitem', { name: 'Design Review' }).click();
  await panel.getByRole('button', { name: 'Board polish', exact: true }).click();
  await expect(panel.getByText('The mock-up leaves out the empty state.').first()).toBeVisible();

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
  await taskPage.getByRole('button', { name: /Plan context/ }).click();
  await expect(taskPage.getByText('Approved mock-up · density')).toBeVisible();
  await expect(
    taskPage.frameLocator('iframe[title^="Mockup"]').getByText('Cards sit closer together.'),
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

  // Show Plan Tasks opens the empty panel; a file dropped on the warm session is read from the folder opened at
  // start.
  await page.getByRole('button', { name: 'Plan Tasks', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Plan Tasks', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const plain = page.getByRole('complementary', { name: 'Plan Tasks' });
  await expect(plain.getByText('Talk it through, or drop a document.')).toBeVisible();
  await expectAccessible(page, 'a plain session with Show Plan Tasks just pressed');
  await page.locator('input[type=file]').setInputFiles({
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

  // The builder closed the panel: a round that lands leaves it closed, and the menu offers Show Plan Tasks.
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'Close Plan Tasks' }).click();
  await expect(plain).toHaveCount(0);
  // With the Plan closed the Sessions panel is back, and the session's row says its Plan waits for Accept.
  await expect(page.locator('[role="option"][data-state="plan_waiting"]')).toHaveCount(1);
  await sendLine(page, 'propose it again');
  await expect(page.getByText('Here is the plan.', { exact: true })).toHaveCount(2);
  await expect(plain).toHaveCount(0);
  await page.getByRole('button', { name: 'More session actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Show Plan Tasks' })).toBeVisible();
  await page.keyboard.press('Escape');
  await archive();

  // A first message that proposes starts the plan with no Show Plan Tasks.
  await newTab();
  await sendLine(page, 'propose it');
  await expect(
    page.getByRole('complementary', { name: 'Plan Tasks' }).getByText('Board polish'),
  ).toBeVisible();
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
    .getByRole('navigation', { name: 'Sections' })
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
  await page.keyboard.press('Escape');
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
  // Every item is a tagged row, set-aside ones too, with a chip per tag; a row opens in the drawer.
  await expect(page.getByRole('heading', { name: 'Lane profile tool list' }).first()).toBeVisible();
  const actRow = page.getByRole('button', { name: /Drop the lane profile's disallowed list/ });
  await expect(page.getByText('Act 1', { exact: true })).toBeVisible();
  await expect(page.getByText('Filtered 1', { exact: true })).toBeVisible();
  await scan(page, [1280, 480], 'a filed report');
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
  await ask.fill('Edit from the discussion');
  await ask.press('Enter');
  await expect(thread.getByText('Edit from the discussion')).toBeVisible({ timeout: 60_000 });
  await expect(thread.getByRole('article')).toHaveCount(2, { timeout: 60_000 });
  // The agent's first change asks where the work happens, in the discussion itself: the same bar Sessions draws,
  // docked over the box. Choosing resumes the turn by itself.
  const where = finding.getByRole('group', { name: 'Where this work happens' });
  await expect(where).toBeVisible({ timeout: 60_000 });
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
  await expect(page.getByRole('switch', { name: 'Pause Radar' })).toBeVisible();
  await expect(page.getByText('Search by Account')).toBeVisible();
  await expect(
    page
      .getByText(/Web search, checked by the judge|Live search on OpenAI|Fetch only|No web tools/)
      .first(),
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
