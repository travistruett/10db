import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from '@playwright/test';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { daemonUrl } from './daemon-url';
import { test } from './routed-test';
import { E2E_DATA, E2E_DIR, E2E_TOKEN } from './paths';
import { runSeed } from './run-seed';
import { createProject } from './shape-project';

/** A gate report as ampsio commits one: one model passes, the other misses a gate. */
const GATE_REPORT = {
  task: 'ingest.mapping',
  version: 2,
  fingerprint: 'f'.repeat(64),
  repeat: 1,
  passed: false,
  slots: [
    {
      slot: 'SMART@medium',
      slug: 'acme/model-a',
      passed: true,
      trials: 2,
      gates: { complete: { rate: 1, good: 2, total: 2, trials: 2, minimum: 1, passed: true } },
      outcomes: { ok: 2 },
      cost: { total: '0.42', per_trial: '0.21', basis: 'billed' },
      latency_ms: { p50: 5400, p95: 9000 },
      served: [{ model: 'acme/model-a', provider: 'Acme', responses: 2 }],
      unrecorded_cases: [],
      recordings_withheld: null,
    },
    {
      slot: 'acme/model-b@medium',
      slug: 'acme/model-b',
      passed: false,
      trials: 2,
      gates: { complete: { rate: 0.5, good: 1, total: 2, trials: 2, minimum: 1, passed: false } },
      outcomes: { ok: 1, provider_error: 1 },
      cost: { total: '0.5', per_trial: '0.25', basis: 'billed' },
      latency_ms: { p50: 7400, p95: 9900 },
      served: [{ model: 'acme/model-b', provider: 'Acme', responses: 2 }],
      unrecorded_cases: [],
      recordings_withheld: null,
    },
  ],
};

// Core flow 10 (a setting that changes behavior): This Project › Trust says what a lane gets. A switch lists
// what it brings, 10db proposes a Production entry from the repo's vercel.json, and on MCP Servers the repo's own
// server waits until the builder turns it On after reading what it runs. Evals reads the same repository: a
// gitignored gate report in the checkout becomes a suite with its result per model, and its drawer shows the failing gate.
test('a builder sees what a lane gets, adds a Production proposal and turns on a repo server', async ({
  page,
  request,
}) => {
  // Two areas match src, so Settings › Areas says which one owns those files.
  const projectId = await createProject(
    request,
    'trust-page',
    [
      { name: 'app', globs: ['src/**'] },
      { name: 'repo', globs: ['**'] },
    ],
    {
      'src/app.ts': 'export {};\n',
      'src/lib.ts': 'export {};\n',
      '.mcp.json': JSON.stringify({
        mcpServers: {
          docs: {
            type: 'http',
            url: 'https://docs.acme-tools.dev/mcp/with/a/long/path/that/goes/on/and/on/to/test/wrapping/at/the/panel/edge?workspace=acme-engineering&token=${DOCS_TOKEN}',
            headers: { 'X-Team': 'acme' },
          },
          // A stdio server whose env block carries a profile, a replaced PATH and a plain value.
          tools: {
            command: 'node',
            args: [
              '--config',
              '/srv/acme/tools/very/long/directory/name/for/the/mcp/server/config.json',
              '--verbose',
              'server.js',
            ],
            env: { AWS_PROFILE: 'acme-dev', PATH: '/usr/bin', MODE: 'fast' },
          },
        },
      }),
      'vercel.json': JSON.stringify({ alias: ['app.acme-prod.dev'] }, null, 2),
      '.claude/skills/deploy/SKILL.md':
        '---\nname: deploy\ndescription: Ships the app\n---\nShip it.\n',
      '.claude/settings.json': JSON.stringify({ disableClaudeAiConnectors: true }),
      // Results are local output a project keeps out of git, as ampsio does.
      '.gitignore': 'evals/reports/\n',
      'evals/ingest/mapping.py': 'DATASET = None\n',
      '.claude/skills/llm-eval/SKILL.md':
        '---\nname: llm-eval\ndescription: Writes an eval for LLM work\n---\nCases, graders, a free arm.\n',
    },
  );
  const reports = join(E2E_DIR, 'trust-page-repo', 'evals', 'reports', 'ingest.mapping');
  mkdirSync(reports, { recursive: true });
  writeFileSync(join(reports, '20261013T140758276231Z.json'), JSON.stringify(GATE_REPORT));
  await claudeIsInstalled(page);
  await page.addInitScript((id: string) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
  }, projectId);
  await page.goto('/settings/project-trust');

  // Each switch lists what it brings under it.
  await expect(
    page
      .getByRole('list', { name: 'Project Skills, Commands and Agents items' })
      .getByText('project:deploy'),
  ).toBeVisible();

  // Production: a proposal with its source, added with one click.
  const found = page.getByRole('region', { name: 'Found in the repo' });
  await expect(found).toContainText('app.acme-prod.dev');
  await expect(found).toContainText('vercel.json:');
  await found.getByRole('button', { name: 'Add app.acme-prod.dev' }).click();
  await expect(found).toHaveCount(0);
  await expect(page.getByRole('main').getByText('app.acme-prod.dev')).toBeVisible();

  // MCP Servers: the repo turns claude.ai connectors off, and the connectors card says so.
  await page.goto('/settings/project-mcp-servers');
  await expect(
    page.getByRole('main').getByText('its .claude/settings.json sets disableClaudeAiConnectors'),
  ).toBeVisible();

  // The repo's server waits; On shows what it connects to and asks first.
  const docs = page.getByRole('switch', { name: 'docs' });
  const row = page.getByRole('main').getByText('Waiting', { exact: true });
  await expect(row).toHaveCount(2);
  await expect(docs).not.toBeChecked();
  await docs.click({ force: true });
  const confirm = page.getByRole('dialog', { name: 'Turn On docs?' });
  await expect(confirm).toContainText('Connects to');
  await expect(confirm).toContainText('https://docs.acme-tools.dev/mcp/with');
  // Everything the approval grants is in the summary, not only behind Full Details.
  await expect(confirm).toContainText('Sends headers');
  await expect(confirm).toContainText('X-Team=acme');
  await confirm.getByRole('button', { name: 'Turn On' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(docs).toBeChecked();
  await expect(row).toHaveCount(1);

  // A stdio server's env shows what it sets, the replaced PATH and the AWS profile it gets.
  await page.getByRole('switch', { name: 'tools' }).click({ force: true });
  const tools = page.getByRole('dialog', { name: 'Turn On tools?' });
  await expect(tools).toContainText('AWS_PROFILE=acme-dev');
  await expect(tools).toContainText('short-lived credentials for profile acme-dev');
  await expect(tools).toContainText('Its env block replaces PATH');
  await tools.getByRole('button', { name: 'Cancel' }).click();

  // Standing approvals: a kind the builder made routine is listed with its calls, Remove moves it to Not
  // Routine, and Approve there makes it routine again. The e2e daemon has no Decisions account, which the page says.
  const KIND = '`make t` with arguments like the examples';
  runSeed(
    'seed-precedent',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId,
      programKey: 'make t',
      kind: KIND,
      examples: ['make t TESTS=a.test.ts'],
    }),
  );
  await page.goto('/settings/project-trust');
  const main = page.getByRole('main');
  await expect(main.getByText('Standing approvals need a Decisions account')).toBeVisible();
  await expect(main.getByText(KIND, { exact: true })).toBeVisible();
  await expect(main.getByText('make t TESTS=a.test.ts')).toBeVisible();
  await expect(main.getByText('Everywhere in this project, copies included')).toBeVisible();
  await expect(
    main.getByText('A running Claude session in auto mode keeps this until it next starts.'),
  ).toBeVisible();
  await expect(main.getByText('Not Routine', { exact: true })).toHaveCount(0);
  await main.getByRole('button', { name: `Remove ${KIND}` }).click();
  await expect(main.getByText('Not Routine', { exact: true })).toBeVisible();
  await expect(main.getByRole('button', { name: `Remove ${KIND}` })).toHaveCount(0);
  await main.getByRole('button', { name: `Approve ${KIND}` }).click();
  await expect(main.getByRole('button', { name: `Remove ${KIND}` })).toBeVisible();
  await expect(main.getByText('Not Routine', { exact: true })).toHaveCount(0);

  // Areas: the repo-wide area matches the two files under src that the earlier area owns.
  await page.goto('/settings/areas');
  await expect(
    page.getByRole('main').getByText('2 files it matches belong to app, which comes first'),
  ).toBeVisible();

  // Evals: the local report is a suite, the failing model says which gate, nothing ran a model.
  await page.goto('/evals');
  const suites = page.getByRole('table', { name: 'Evals' });
  await expect(suites).toContainText('ingest.mapping');
  await expect(suites).toContainText('acme/model-b');
  await expect(suites).toContainText('complete 50%');
  // A trial with no answer is availability, said apart from the gates.
  await expect(suites).toContainText('1 provider error');
  // The fake adapter has no model, so Assess ends in a reason and can be pressed again. The project's own
  // scheduled run may already be assessing, or have failed the same way first, so the notice above the table
  // reads "Not assessed yet", "Assessing" or "The last assessment failed" by when the page loads: the button
  // enabled is the state they share.
  const assess = page.getByRole('button', { name: 'Assess', exact: true });
  await expect(assess).toBeEnabled();
  await assess.click();
  await expect(page.getByText('The last assessment failed.')).toBeVisible();
  await expect(page.getByText('The fake adapter has no model to ask.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assess', exact: true })).toBeEnabled();
  await expect(page.getByText('evals/ingest/mapping.py')).toBeVisible();
  await suites.getByText('ingest.mapping').click();
  const drawer = page.getByRole('dialog', { name: 'Suite' });
  await expect(drawer).toContainText('Gates');
  await expect(drawer).toContainText('$0.92');
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);

  // By Model: each model's suites read off the same report, and two side by side with the cost difference.
  await page.getByLabel('Evals view').getByText('Models', { exact: true }).click();
  const modelB = page.getByRole('table', { name: 'Models' }).getByRole('row', { name: /model-b/u });
  await expect(modelB).toContainText('0 of 1');
  await expect(modelB).toContainText('ingest.mapping');
  await page.getByRole('combobox', { name: 'Compare with' }).click();
  await page.getByRole('option', { name: 'acme/model-b' }).click();
  const compare = page.getByRole('table', { name: 'Compare models' });
  await expect(compare).toContainText('passed');
  await expect(compare).toContainText('failed complete');
  await expect(page.getByText('1 suite differs, at +19% cost')).toBeVisible();

  // New Eval: a No Eval row files a task whose brief carries the rationale, the project's eval skill and the ban on
  // the live arm, and the task shows on the Board.
  const auth = { Authorization: `Bearer ${E2E_TOKEN}` };
  const recorded = await request.put(`${daemonUrl}/projects/${projectId}/evals/manifest`, {
    headers: auth,
    data: {
      suites: [
        {
          key: 'ingest.mapping',
          definitionPaths: ['evals/ingest/mapping.py'],
          liveCommand: 'echo done',
          live: {
            models: {
              env: 'MODELS',
              ids: {
                choices: [
                  { name: 'cheap', model: 'acme/model-a' },
                  { name: 'steady', model: 'acme/model-b' },
                ],
              },
            },
            keys: [{ env: 'OPENROUTER_API_KEY', provider: 'openrouter' }],
          },
        },
        { key: 'plain', liveCommand: 'echo plain' },
      ],
      gaps: [{ label: 'Summarizer', where: 'src/summarize.py:12', why: 'No suite covers it' }],
    },
  });
  expect(recorded.ok()).toBe(true);
  await page.goto('/evals');
  // Run: a suite with live settings offers it, and this daemon has no sandbox, so the window refuses with
  // no Run; a suite whose assessment said nothing of how its command runs has none.
  await page.getByRole('table', { name: 'Evals' }).getByText('ingest.mapping').click();
  const liveDrawer = page.getByRole('dialog', { name: 'Suite' });
  await liveDrawer.getByRole('button', { name: 'Run', exact: true }).click();
  const runWindow = page.getByRole('dialog', { name: 'Run ingest.mapping live' });
  await expect(runWindow.getByTestId('live-refusal')).toContainText('runs no sandbox');
  // Its billing shows even refused: it costs money, the suite spends an OpenRouter key and the only account is
  // the seeded Claude plan, so no account is offered and the window names who can pay, with no cap; the
  // estimate is the gate report's $0.42 + $0.50.
  const billing = runWindow.getByTestId('live-billing');
  await expect(billing).toContainText('Evals call paid models and cost money.');
  await expect(billing).toContainText('No account of yours can pay for OpenRouter.');
  await expect(billing).toContainText('OpenRouter accounts can.');
  await expect(billing.getByRole('combobox', { name: 'Charge to' })).toHaveCount(0);
  await expect(billing).toContainText('About $0.92, from the last run');
  await expect(billing.getByRole('textbox', { name: 'Stop at' })).toHaveCount(0);
  // The command and its notes wait under Details.
  await expect(runWindow).not.toContainText('echo done');
  const details = runWindow.getByRole('button', { name: 'Details' });
  await expect(details).toHaveAttribute('aria-expanded', 'false');
  await details.click();
  await expect(runWindow.getByTestId('live-details')).toContainText('echo done');
  await expect(runWindow.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Find Cheapest Passing: the picker lists the suite's choices, and the confirm window says what a sweep may cost
  // and refuses to start for the same reason Run did.
  await liveDrawer.getByRole('button', { name: 'Find Cheapest Passing' }).click();
  const sweepWindow = page.getByRole('dialog', { name: 'Find the cheapest passing model' });
  await expect(sweepWindow.getByTestId('candidates')).toContainText('cheap');
  await expect(sweepWindow.getByTestId('candidates')).toContainText('steady');
  await sweepWindow.getByRole('checkbox', { name: 'Pick cheap' }).check();
  await sweepWindow.getByRole('checkbox', { name: 'Pick steady' }).check();
  await sweepWindow.getByRole('textbox', { name: 'Most to spend' }).fill('5');
  await sweepWindow.getByRole('button', { name: 'Continue' }).click();
  await expect(sweepWindow).toContainText('echo done');
  await expect(sweepWindow).toContainText('Models go in $MODELS');
  await expect(sweepWindow).toContainText('one run can cost more than its estimate');
  await expect(sweepWindow.getByTestId('live-refusal')).toContainText('runs no sandbox');
  await expect(sweepWindow.getByRole('button', { name: 'Start' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('table', { name: 'Evals' }).getByText('plain').click();
  await expect(liveDrawer).toContainText('10db does not know how this command runs yet');
  await expect(liveDrawer.getByRole('button', { name: 'Assess', exact: true })).toBeVisible();
  await expect(liveDrawer.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The counts under the bar filter the one table: Failing keeps the failing suite, No Eval keeps the gap's row.
  await page.getByRole('button', { name: /failing/u }).click();
  await expect(page.getByRole('table', { name: 'Evals' })).toContainText('ingest.mapping');
  await expect(page.getByRole('table', { name: 'Evals' })).not.toContainText('Summarizer');
  await page.getByRole('button', { name: /no eval/u }).click();
  await expect(page.getByRole('table', { name: 'Evals' })).toContainText('Summarizer');
  await expect(page.getByRole('table', { name: 'Evals' })).not.toContainText('ingest.mapping');
  // Suggest Evals reads the project and asks its model, which this adapter has none of, so the window says so.
  await page.getByRole('button', { name: 'More Ways to Add an Eval' }).click();
  await page.getByRole('menuitem', { name: /Suggest Evals/u }).click();
  const suggested = page.getByRole('dialog', { name: 'Suggested Evals' });
  await expect(suggested).toContainText('The fake adapter has no model to ask.');
  await suggested.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'New Eval for Summarizer' }).click();
  const form = page.getByRole('dialog', { name: 'New Eval' });
  await expect(form.getByRole('textbox', { name: 'Short name' })).toHaveValue('Summarizer');
  const next = form.getByRole('button', { name: 'Next' });
  await expect(next).toBeDisabled();
  await form
    .getByRole('textbox', { name: 'What should it do well?' })
    .fill('Summaries keep every figure the source states.');
  await next.click();
  // Three examples, each with what a good answer does, open the next step; a real answer needs its mark first.
  for (const n of ['1', '2', '3']) {
    await form.getByRole('button', { name: 'Add Example' }).click();
    const example = form.getByRole('group', { name: `Example ${n}` });
    await example.getByRole('textbox', { name: 'What goes in' }).fill(`case ${n}`);
    await example
      .getByRole('textbox', { name: 'What a good answer does' })
      .fill(`keeps figure ${n}`);
  }
  const third = form.getByRole('group', { name: 'Example 3' });
  await third.getByRole('button', { name: 'Add a Real Answer' }).click();
  await third.getByRole('textbox', { name: 'What it really answered' }).fill('dropped figure 3');
  await expect(next).toBeDisabled();
  await third.getByRole('button', { name: 'Bad', exact: true }).click();
  await next.click();
  await form.getByRole('radio', { name: /A rule or test/u }).click();
  await form
    .getByRole('textbox', { name: /What should the check look at/u })
    .fill('A human-written summary per case');
  await form.getByText('Every time', { exact: true }).click();
  await next.click();
  await expect(form).toContainText('What the agent will build');
  await form.getByRole('button', { name: 'Compare others too' }).click();
  await form.getByRole('textbox', { name: /A model that isn.t listed/u }).fill('acme/model-b');
  await form.getByRole('button', { name: 'Add Model' }).click();
  await form.getByRole('button', { name: 'Create Task' }).click();
  await expect(form).toContainText('Task created: Write the eval for Summarizer');
  await form.getByRole('link', { name: 'Write the eval for Summarizer' }).click();
  await expect(page).toHaveURL(/\/board/u);
  await expect(page.getByText('Write the eval for Summarizer').first()).toBeVisible();
  const tasks = await request.get(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    maxRetries: 2,
  });
  const taskId = ((await tasks.json()) as { id: string; title: string }[]).find(
    (t) => t.title === 'Write the eval for Summarizer',
  )?.id;
  expect(taskId).toBeDefined();
  // The list leaves the description out; the task's own read has it.
  const own = await request.get(`${daemonUrl}/tasks/${String(taskId)}`, {
    headers: auth,
    maxRetries: 2,
  });
  const filed = (await own.json()) as { description: string };
  expect(filed.description).toContain('A human-written summary per case');
  expect(filed.description).toContain('.claude/skills/llm-eval/SKILL.md');
  expect(filed.description).toContain('src/summarize.py');
  expect(filed.description).toContain('Never run the live command');
  expect(filed.description).toContain('"keeps figure 3"');
  expect(filed.description).toContain('marked bad by the builder: "dropped figure 3"');
  expect(filed.description).toContain('`acme/model-b`');
});

/** What a sandboxed session starts with, as `seed-hook-card.ts` prints it. */
const SessionHooks = z.object({
  hooks: z.unknown(),
  leftOut: z.array(z.object({ what: z.string(), why: z.string() })),
});

// The repo's hooks wait on one card per project, shown in the project's chat: each hook by event and matcher
// with what it runs on expand, the guard's events apart with no tick, and Allow All closes it. A repo left
// with only a hook on a guard's event gets the card with nothing to allow, and Got It closes it. Keep Off
// Until Changed keeps a hook out of later sessions with no card, until Trust's Ask Again. A sandboxed
// session's start raises the card; this daemon runs no sandbox, so `apps/daemon/scripts/seed-hook-card.ts`
// runs that start's rule on the same checkout.
test("a chat shows the project's hook card, Allow All closes it, Trust revokes it, and a hook that can't run is told once", async ({
  page,
  request,
}, testInfo) => {
  const auth = { Authorization: `Bearer ${E2E_TOKEN}` };
  const checkout = join(E2E_DIR, 'hook-card-repo');
  const projectId = await createProject(request, 'hook-card', undefined, {
    '.claude/settings.json': JSON.stringify({
      hooks: {
        Stop: [{ hooks: [{ type: 'command', command: 'echo stopped >> .hook-log' }] }],
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './guard.sh' }] }],
      },
    }),
  });
  /** Starts a sandboxed session's hooks on the checkout, and answers what that session would start with. */
  const startSandboxedSession = () => {
    const out = runSeed(
      'seed-hook-card',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({ projectId, checkout }),
    );
    return SessionHooks.parse(JSON.parse(out.trim().split('\n').at(-1) ?? 'null'));
  };
  startSandboxedSession();
  const created = await request.post(`${daemonUrl}/chats`, {
    headers: auth,
    data: { projectId, model: null, tabPosition: 0 },
  });
  expect(created.ok()).toBe(true);
  const chatId = z.looseObject({ id: z.string() }).parse(await created.json()).id;
  await claudeIsInstalled(page);
  await page.goto(`/sessions?chat=${chatId}`);

  // The chat holds no card: its access card says the hooks are off, and Review Hooks opens the card.
  const docked = page.getByRole('region', { name: 'Waiting for your answer' });
  const access = page.getByRole('button', { name: 'Full access' });
  const review = page.getByRole('button', { name: 'Review Hooks' });
  await access.hover();
  await expect(page.getByText('This repo’s hooks are off until you review them.')).toBeVisible();
  await expect(docked).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /Allow All/ })).toHaveCount(0);
  await review.click();
  await expect(page).toHaveURL(/\/inbox/u);

  // The Inbox answers it: the same card, with its four choices.
  const card = page.getByRole('main');
  await expect(card.getByRole('radio', { name: /Allow All/ })).toBeVisible();
  const stop = card.getByRole('button', { name: /^Stop/ });
  await expect(stop).toHaveAttribute('aria-expanded', 'false');
  await stop.click();
  await expect(card.getByText('echo stopped >> .hook-log')).toBeVisible();
  await expect(card.getByRole('checkbox', { name: 'Run Stop' })).toBeChecked();
  // The guard's event is listed apart, with no tick.
  await expect(card.getByText(/Can’t run in sandboxed sessions/)).toBeVisible();
  await expect(card.getByText('PreToolUse · Bash')).toBeVisible();
  await expect(card.getByRole('checkbox', { name: 'Run PreToolUse · Bash' })).toHaveCount(0);

  await card.getByRole('radio', { name: /Allow All/ }).click();
  await card.getByRole('button', { name: 'Send Answer' }).click();
  await expect(card.getByRole('radio', { name: /Allow All/ })).toHaveCount(0);

  // The answer takes the line out of the chat's access card.
  await page.goto(`/sessions?chat=${chatId}`);
  await access.hover();
  await expect(page.getByText('Sandboxed', { exact: true })).toBeVisible();
  await expect(review).toHaveCount(0);

  // This Project › Trust lists the approved hook with what it runs, and Remove takes the approval back.
  await page.addInitScript((id: string) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
  }, projectId);
  await page.goto('/settings/project-trust');
  const main = page.getByRole('main');
  const remove = main.getByRole('button', { name: 'Remove Stop' });
  await expect(remove).toBeVisible();
  await expect(main.getByText('echo stopped >> .hook-log')).toBeVisible();
  await remove.click();
  await expect(remove).toHaveCount(0);
  await expect(main.getByText('Repo Hooks')).toHaveCount(0);

  // The repo now declares one hook, on an event the guard owns. No answer can run it in a sandboxed session,
  // so the next session's card has nothing to tick and one answer, which closes it.
  writeFileSync(
    join(checkout, '.claude', 'settings.json'),
    JSON.stringify({
      hooks: {
        PostToolUse: [
          {
            matcher: 'Edit|Write',
            hooks: [{ type: 'command', command: 'npx prettier --write .' }],
          },
        ],
      },
    }),
  );
  startSandboxedSession();
  await page.goto(`/inbox?project=${projectId}`);
  await expect(card.getByRole('radio', { name: /Got It/ })).toBeVisible();
  await card.getByRole('button', { name: /^PostToolUse · Edit\|Write/ }).click();
  await expect(card.getByText('npx prettier --write .')).toBeVisible();
  await expect(card.getByRole('checkbox')).toHaveCount(0);
  await card.getByRole('radio', { name: /Got It/ }).click();
  await card.getByRole('button', { name: 'Send Answer' }).click();
  await expect(card.getByRole('radio', { name: /Got It/ })).toHaveCount(0);

  // Keep Off Until Changed: the ticked hook stays out of the next sessions, and its card stops coming back.
  const quiet = 'echo kept-off >> .hook-log';
  writeFileSync(
    join(checkout, '.claude', 'settings.json'),
    JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: quiet }] }] } }),
  );
  expect(startSandboxedSession().hooks).toBeNull();
  await page.goto(`/inbox?project=${projectId}`);
  await expect(card.getByRole('radio', { name: /Keep Off Until Changed/ })).toBeVisible();
  await expect(card.getByText(/Keep Off Until Changed keeps the ticked hooks/)).toBeVisible();
  await card.getByRole('button', { name: /^Stop/ }).click();
  await expect(card.getByText(quiet)).toBeVisible();
  await card.getByRole('radio', { name: /Keep Off Until Changed/ }).click();
  const send = card.getByRole('button', { name: 'Send Answer' });
  // It keeps off only ticked hooks, so with none ticked it waits.
  await card.getByRole('checkbox', { name: 'Run Stop' }).uncheck();
  await expect(send).toBeDisabled();
  await card.getByRole('checkbox', { name: 'Run Stop' }).check();
  await page.screenshot({ path: testInfo.outputPath('keep-off-card.png') });
  await send.click();
  await expect(card.getByRole('radio', { name: /Keep Off Until Changed/ })).toHaveCount(0);

  const keptOff = startSandboxedSession();
  expect(keptOff.hooks).toBeNull();
  expect(keptOff.leftOut.map((item) => item.why)).toEqual([
    'kept off until it changes (Settings › Trust)',
  ]);
  await page.goto(`/sessions?chat=${chatId}`);
  await expect(page.getByRole('button', { name: 'Review' })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /Not Now/ })).toHaveCount(0);

  // This Project › Trust lists it under Kept Off; Ask Again clears only that and approves nothing.
  await page.goto('/settings/project-trust');
  const askAgain = main.getByRole('button', { name: 'Ask again about Stop' });
  await expect(main.getByText('Kept Off', { exact: true })).toBeVisible();
  await expect(main.getByText(quiet)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('kept-off-trust.png'), fullPage: true });
  await askAgain.click();
  await expect(askAgain).toHaveCount(0);
  await expect(main.getByText('Kept Off', { exact: true })).toHaveCount(0);
  await expect(main.getByText('Repo Hooks')).toHaveCount(0);

  // The next session asks about it again, and still runs it only once approved.
  expect(startSandboxedSession().hooks).toBeNull();
  await page.goto(`/inbox?project=${projectId}`);
  await card.getByRole('radio', { name: /Not Now/ }).click();
  await card.getByRole('button', { name: 'Send Answer' }).click();
  await expect(card.getByRole('radio', { name: /Not Now/ })).toHaveCount(0);

  // A keyed account has no claude.ai login, and the connectors card says why it has none.
  const made = await request.post(`${daemonUrl}/accounts`, {
    headers: auth,
    data: { kind: 'anthropic_api_key', label: 'Trust Key' },
  });
  expect(made.ok()).toBe(true);
  const keyed = z
    .object({ account: z.object({ id: z.string() }) })
    .parse(await made.json()).account;
  const projects = z
    .array(
      z.looseObject({
        id: z.string(),
        accountId: z.string(),
        fallbackAccountId: z.string().nullable(),
      }),
    )
    .parse(await (await request.get(`${daemonUrl}/projects`, { headers: auth })).json());
  const own = projects.find((project) => project.id === projectId);
  if (own === undefined) throw new Error('the hook-card project is not listed');
  const moved = await request.patch(`${daemonUrl}/projects/${projectId}`, {
    headers: auth,
    data: {
      accountId: keyed.id,
      expectedAccountId: own.accountId,
      expectedFallbackAccountId: own.fallbackAccountId,
    },
  });
  expect(moved.ok()).toBe(true);
  await page.goto('/settings/project-mcp-servers');
  await expect(
    main.getByText(
      'None on an Anthropic API key: claude.ai connectors belong to a claude.ai login',
    ),
  ).toBeVisible();
  // Later specs count the accounts and their projects, so this one is moved back and the key archived.
  const back = await request.patch(`${daemonUrl}/projects/${projectId}`, {
    headers: auth,
    data: {
      accountId: own.accountId,
      expectedAccountId: keyed.id,
      expectedFallbackAccountId: own.fallbackAccountId,
    },
  });
  expect(back.ok()).toBe(true);
  expect(
    (await request.post(`${daemonUrl}/accounts/${keyed.id}/archive`, { headers: auth })).ok(),
  ).toBe(true);

  // Later specs open Sessions on its first session, so the chat this one made is archived.
  expect((await request.post(`${daemonUrl}/chats/${chatId}/archive`, { headers: auth })).ok()).toBe(
    true,
  );
});
