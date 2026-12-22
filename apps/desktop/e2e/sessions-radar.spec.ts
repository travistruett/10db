import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { claudeIsInstalled } from './claude-is-installed';
import { openBriefRow } from './open-brief-row';
import { test } from './routed-test';
import { daemonUrl } from './daemon-url';
import { escapeMenu } from './escape-menu';
import { E2E_DIR } from './paths';
import { FILES, Workstreams } from './session-fixtures';
import { sessionRow } from './session-rows';
import { auth, createProject } from './shape-project';

// Radar on the real daemon: a question in Check files a report, its findings become a task, a decision or a
// set-aside, and a topic runs on a rhythm. It adds its own projects and ends with no run left going. The flow is
// four stages in one serial block, each inside the default limit: a stage gets a fresh page, and what the
// daemon holds (projects, the report, its findings, the topics) carries from one to the next.

// The page of a stage: the Claude Code check answered, the project and the dark scheme chosen, a desktop window.
async function openStage(page: Page, projectId: string): Promise<void> {
  await claudeIsInstalled(page);
  await page.addInitScript((id) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
    window.localStorage.setItem('mantine-color-scheme-value', 'dark');
  }, projectId);
  await page.setViewportSize({ width: 1280, height: 900 });
}

test.describe.serial('Radar', () => {
  // The project the first stage makes; the later stages open on it.
  let projectId = '';

  test('Radar: the Check box, its ideas, the project field and the model chip', async ({
    page,
    request,
  }) => {
    projectId = await createProject(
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
    await openStage(page, projectId);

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
    await page
      .getByRole('region', { name: 'Check' })
      .getByRole('button', { name: 'Ideas' })
      .click();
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
    await page
      .getByRole('region', { name: 'Check' })
      .getByRole('button', { name: 'Ideas' })
      .click();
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
  });

  test('Radar: a question files a report, its finding is discussed, and Sessions and Inbox show the report', async ({
    page,
    request,
  }) => {
    await openStage(page, projectId);
    await page.goto('/radar');
    const box = page.getByRole('textbox', { name: 'What to research' });
    await expect(box).toBeVisible();
    // The box names the rail's project once the project list has loaded; until then it reads All projects and
    // sends nothing.
    await expect(page.getByRole('button', { name: 'Project to check against' })).toContainText(
      'sessions-radar',
    );
    // Enter is a new line, ⌘↵ submits and the page goes to the report, which shows the run and then the report.
    await box.fill('Should the lane profile list fewer entries?');
    await box.press('Meta+Enter');
    await expect(page).toHaveURL(/\/radar\/runs\/rrn_/);
    await expect(page.getByRole('heading', { name: 'Findings', exact: true })).toBeVisible({
      timeout: 60_000,
    });
    // Rows sit under a header per verdict, the filtered ones fold behind a footer, and a row opens in the drawer.
    await expect(
      page.getByRole('heading', { name: 'Lane profile tool list' }).first(),
    ).toBeVisible();
    const actRow = page.getByRole('button', { name: /Drop the lane profile's disallowed list/ });
    await expect(
      page.getByRole('region', { name: 'Act' }).getByText('· 1 · do these'),
    ).toBeVisible();
    const showFiltered = page.getByRole('button', { name: /^Show 1 filtered/ });
    await expect(showFiltered).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('region', { name: 'Filtered' })).toHaveCount(0);
    await showFiltered.click();
    const hideFiltered = page.getByRole('button', { name: 'Hide filtered' });
    await expect(hideFiltered).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('region', { name: 'Filtered' })).toBeVisible();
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

    // Sessions lists the discussion with Radar's mark, and its menu leads back to the finding.
    await page.goto('/sessions');
    const discussionRow = sessionRow(page, /Drop the lane profile's/);
    await expect(discussionRow.locator('[data-origin="radar_finding"]')).toBeVisible();
    await discussionRow.click();
    await page.getByRole('button', { name: 'More session actions' }).click();
    await page.getByRole('menuitem', { name: 'Open Radar Report' }).click();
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

    // The report is one line in Activity: nothing waits on the builder, so the Inbox holds no card for it.
    await page.goto(`/factory?project=${projectId}`);
    await page.getByRole('button', { name: 'Activity', exact: true }).click();
    const activity = page.getByRole('dialog', { name: 'Activity' });
    await expect(
      activity.getByRole('button', { name: /Report ready: Lane profile tool list/ }),
    ).toBeVisible();
    // It is an update in the Inbox too, and no decision: opening it there shows its findings and reads it.
    await page.goto('/inbox');
    await expect(page.getByRole('radiogroup', { name: 'Inbox list' })).toBeVisible();
    await expect(page.getByText('Report ready: Lane profile')).toHaveCount(0);
    await page
      .getByRole('radiogroup', { name: 'Inbox list' })
      .locator('label', { hasText: 'Updates' })
      .click();
    await page.getByRole('option', { name: /Lane profile tool list/ }).click();
    await expect(
      page.getByRole('article', { name: /Drop the lane profile's disallowed list/ }),
    ).toBeVisible();
    await page.screenshot({ path: join(E2E_DIR, 'updates-radar.png') });
    await page.getByRole('button', { name: 'Open in Radar' }).click();
    await expect(page).toHaveURL(/\/radar\/runs\/rrn_/);
  });

  test('Radar: a finding becomes a task, a decision and a set-aside, and a topic is drafted, run and discussed', async ({
    page,
    request,
  }) => {
    await openStage(page, projectId);
    await page.goto('/radar');
    const railRow = page
      .getByRole('navigation', { name: 'Radar panel' })
      .getByRole('link', { name: /Lane profile tool list/ });
    await railRow.click();
    await expect(page).toHaveURL(/\/radar\/runs\/rrn_/);
    const actRow = page.getByRole('button', { name: /Drop the lane profile's disallowed list/ });
    const finding = page
      .getByRole('complementary', { name: 'Finding' })
      .or(page.getByRole('dialog', { name: 'Finding' }));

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
    await openBriefRow(page.getByRole('dialog', { name: 'Task' }), 'Found by');
    await expect(why.getByRole('link', { name: 'Lane profile tool list' })).toBeVisible();
    await expect(why.getByText("Drop the lane profile's disallowed list")).toBeVisible();
    await expect(why.getByText('Lanes start with a shorter prompt.')).toBeVisible();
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
    await dialog.getByRole('textbox', { name: 'Reason' }).fill('One lane tells us nothing yet.');
    await dialog.getByRole('textbox', { name: 'Reason' }).press('Meta+Enter');
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(watchRow).toContainText('Not now');
    await expect(tryRow).toContainText('Decided');
    await expect(page.getByText('3 of 3 decided')).toBeVisible();

    // With nothing left to read the Home row's count goes, and the one-off stays under its project's folder.
    const panel = page.getByRole('navigation', { name: 'Radar panel' });
    await expect(panel.getByText('to read')).toHaveCount(0);
    await expect(panel.getByText('Lane profile tool list')).toBeVisible();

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
    await expect(
      page.getByRole('heading', { name: 'Lane prompts, trimmed' }).first(),
    ).toBeVisible();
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
  });

  test('Radar: a topic is paused, a recommendation and a template start drafts, and Watch weekly saves a topic', async ({
    page,
    request,
  }) => {
    await openStage(page, projectId);
    const panel = page.getByRole('navigation', { name: 'Radar panel' });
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
    await page
      .getByRole('region', { name: 'Check' })
      .getByRole('button', { name: 'Ideas' })
      .click();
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
    await page
      .getByRole('region', { name: 'Check' })
      .getByRole('button', { name: 'Ideas' })
      .click();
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
});
