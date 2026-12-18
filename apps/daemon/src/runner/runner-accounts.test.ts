import { AccountCardChoice, AccountKind, type WorkstreamId } from '@10db/contracts';
import {
  getAccount,
  getProject,
  getTask,
  insertTask,
  insertKind,
  listEventsAfter,
  listInbox,
  listSessions,
  patchAccount,
  replaceAccountModels,
  patchProject,
  patchTask,
  schema,
  seedAccount,
} from '@10db/db';
import { readSkillBody } from '@10db/harness';
import { describe, expect, it } from 'vitest';
import { startWait } from './start-wait';
import { HANDOFF_NUDGE, HANDOFF_NUDGE_ACCOUNT } from '../briefing';
import { accountItemLabel } from '../environment';
import { handoffArgs } from '../../test/fixtures';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { write, commit, turn, runnerScenario } from '../../test/runner-scenario';

let engine: TestEngine;
const { ws, transitions, moveTo, requeue } = runnerScenario(() => engine);

/** The `workstream.changed` events that marked a run as handing off, in order (`handingOff` is true on them). */
const handoffAsks = (id?: WorkstreamId) =>
  listEventsAfter(engine.store.db, 0, 1000).filter(
    (e) =>
      e.type === 'workstream.changed' &&
      e.data['handingOff'] === true &&
      (id === undefined || e.entityId === id),
  );

describe('accounts', () => {
  it('pauses the account and sends no prompt when the identity differs, then resumes after Resume or confirms the identity', async () => {
    engine = await createTestEngine({ Alpha: [[turn]] });
    engine.adapter.seen = () => ({ email: 'someone-else@example.com' });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.adapter.prompts).toEqual([]);
    expect(ws(workstream.id)).toMatchObject({
      state: 'PAUSED_LIMIT',
      nextAction: { kind: 'start' },
    });
    expect(engine.accounts.isPaused(engine.project.accountId)).toBe(true);
    const card = listInbox(engine.store.db, { states: ['OPEN'] })[0];
    expect(card?.body).toContain('someone-else@example.com');
    expect(transitions(workstream.id).filter((t) => t.endsWith('->FAILED'))).toEqual([]);

    engine.adapter.seen = () => ({});
    if (!card) throw new Error('no refusal card');
    engine.inbox.answer(card.id, { choice: AccountCardChoice.Resume });
    expect(ws(workstream.id).state).toBe('QUEUED');

    // A different identity can also be confirmed from the refusal card: that resumes the account
    // and re-queues the lane the same way, and the account expects the new identity from then on.
    engine.adapter.seen = () => ({ email: 'someone-else@example.com' });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.accounts.isPaused(engine.project.accountId)).toBe(true);
    const confirm = listInbox(engine.store.db, { states: ['OPEN'] })[0];
    if (!confirm) throw new Error('no refusal card');
    expect(confirm.options.map((o) => o.label)).toContain('Confirm');
    engine.inbox.answer(confirm.id, { choice: AccountCardChoice.Confirm });
    expect(getAccount(engine.store.db, engine.project.accountId).expectedIdentity).toBe(
      'someone-else@example.com',
    );
    expect(engine.accounts.isPaused(engine.project.accountId)).toBe(false);
    expect(ws(workstream.id).state).toBe('QUEUED');
  });

  it('refuses an API-key account whose Keychain secret changed, before any session row', async () => {
    engine = await createTestEngine(
      { Alpha: [[turn]] },
      {},
      {},
      {
        account: { kind: 'anthropic_api_key', label: 'Client key' },
        secret: 'sk-ant-api03-original-key',
      },
    );
    engine.keychain.write(
      `account:${engine.project.accountId}`,
      'sk-ant-api03-someone-elses',
      accountItemLabel(AccountKind.AnthropicApiKey, 'someone else'),
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(listSessions(engine.store.db, workstream.id)).toEqual([]);
    expect(ws(workstream.id).state).toBe('PAUSED_LIMIT');
    const cards = listInbox(engine.store.db, { states: ['OPEN'] });
    expect(cards.map((c) => c.title)).toEqual(['Client key: sessions refused']);
    expect(JSON.stringify(cards)).not.toContain('sk-ant');
  });

  it("gives the gate the project env, never the account's key", async () => {
    engine = await createTestEngine(
      { Alpha: [[write('src/api/a.txt'), commit('op-key-0001', ['src/api/a.txt']), turn]] },
      { gateCommand: 'test -z "$ANTHROPIC_API_KEY"' },
      {},
      {
        account: { kind: 'anthropic_api_key', label: 'Client key' },
        secret: 'sk-ant-api03-gate-must-not-see',
      },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
  });
});

describe('a start that sent no prompt', () => {
  // Escaped bug: a two-minute provider timeout used six runs' retries in 68 seconds and left six failed cards.
  const startFails = {
    do: 'start_fails' as const,
    message: 'Codex could not read the account (account/read). No prompt was sent.',
  };

  it('waits and tries again without charging a recovery attempt, and six runs raise one account card', async () => {
    const titles = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
    engine = await createTestEngine(Object.fromEntries(titles.map((t) => [t, [[startFails]]])), {
      areas: titles.map((t) => ({ name: t.toLowerCase(), globs: [`src/${t.toLowerCase()}/**`] })),
    });
    const runs = titles.map((title) => engine.addTask(title, [title.toLowerCase()]).workstream);
    for (const run of runs) {
      engine.launch(run.id);
      await engine.runner.idle();
    }

    for (const run of runs) {
      expect(ws(run.id)).toMatchObject({ state: 'QUEUED', recoveryAttempts: 0 });
      expect(startWait(engine.store.db, run.id)).toMatchObject({ waits: 1 });
    }
    const open = listInbox(engine.store.db, { states: ['OPEN'] });
    expect(open.map((card) => card.title)).toEqual([
      expect.stringContaining("can't start sessions: Codex could not read the account"),
    ]);
  });
});

describe('moving accounts', () => {
  it("briefs for the account a lane moved to, session by session, with a task's kinds' skills named for Claude and inlined for Codex", async () => {
    engine = await createTestEngine({
      Alpha: [
        [
          {
            do: 'mcp',
            tool: 'write_handoff',
            args: handoffArgs('op-brief-0000', 'Write the second file'),
          },
          { do: 'rate_limit', status: 'rejected', resetsInSeconds: 600 },
        ],
        [write('src/api/b.txt'), commit('op-brief-0001', ['src/api/b.txt']), turn],
      ],
    });
    engine.state.write((ctx) =>
      insertKind(ctx, { key: 'craft', label: 'Craft', skills: ['brainstorming'] }),
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], {
      flow: 'quick',
      kinds: ['craft'],
    });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('PAUSED_LIMIT');

    const chatgpt = seedAccount(engine.store, { kind: 'codex_signin', label: 'ChatGPT plan' });
    engine.state.write((ctx) =>
      patchAccount(ctx, chatgpt.id, { expectedIdentity: 'chatgpt@example.com' }),
    );
    moveTo(chatgpt.id);
    requeue(workstream.id);
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');

    const [claude, codex] = engine.adapter.prompts.map((p) => p.prompt);
    expect(claude).toContain('Change files with the Edit or Write tool');
    expect(claude).not.toContain('apply_patch');
    expect(codex).toContain('Change files with apply_patch');
    expect(codex).toContain('In this session, the Edit or Write tool means apply_patch.');
    // The implementer's skills are in the briefing itself, as a Codex lane loads no plugin.
    expect(codex).toContain(readSkillBody('test-first') ?? 'missing');
    expect(claude).not.toContain(readSkillBody('test-first') ?? 'missing');
    // The project's own record is not what the briefing follows.
    expect(getProject(engine.store.db, engine.project.id).harnesses).toEqual(
      engine.project.harnesses,
    );
    // The implementer's own skills stay, and the kind's come after them.
    const kindSkill = readSkillBody('brainstorming') ?? 'missing';
    expect(claude).toContain(
      'Skills for this step, each used only when it says it applies: test-first, handoff, brainstorming.',
    );
    expect(claude).not.toContain(kindSkill);
    expect(codex).toContain(kindSkill);
    // A small change by a Light task adds no review step.
    expect(ws(workstream.id).steps.map((s) => s.role)).toEqual(['implement']);
  });
});

describe('resuming a session', () => {
  // Value: protects=a lane never resumes a session on another harness; fails_when=the resume check compares the
  // account but not the harness; why_new=recovery (core); no_claim=the warm-chat and admission-write checks,
  // covered by review.
  it('starts fresh, not a resume, when the session it would resume ran on another harness of the same account', async () => {
    engine = await createTestEngine({
      Alpha: [
        [{ do: 'crash', message: 'boom' }],
        [write('src/api/b.txt'), commit('op-pair-0001', ['src/api/b.txt']), turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha', ['api']);
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).nextAction.kind).toBe('resume');
    // The row of a session the project ran on the account's other harness: no account kind produces it today.
    engine.store.db.update(schema.sessions).set({ provider: 'codex' }).run();

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(engine.adapter.prompts).toHaveLength(2);
    expect(engine.adapter.prompts[1]?.resume).toBeNull();
  });
});

describe('usage thresholds', () => {
  it('asks a lane on the account to hand off once, in the account words, and runs its next session on the fallback', async () => {
    const nearLimit = (utilization: number) => ({
      do: 'rate_limit' as const,
      status: 'allowed_warning' as const,
      resetsInSeconds: 3600,
      utilization,
      limitType: 'five_hour',
    });
    engine = await createTestEngine({
      Alpha: [
        [
          nearLimit(0.96),
          { do: 'await_message', contains: 'near its usage limit' },
          nearLimit(0.97),
          {
            do: 'mcp',
            tool: 'write_handoff',
            args: handoffArgs('op-usage-0001', 'Write the second file'),
          },
          turn,
        ],
        [write('src/api/b.txt'), commit('op-usage-0002', ['src/api/b.txt']), turn],
      ],
    });
    const fallback = seedAccount(engine.store, {
      kind: 'claude_subscription',
      label: 'Second plan',
    });
    engine.state.write((ctx) =>
      patchAccount(ctx, fallback.id, { expectedIdentity: 'second@example.com' }),
    );
    engine.state.write((ctx) =>
      patchProject(ctx, engine.project.id, { fallbackAccountId: fallback.id }),
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(handoffAsks(workstream.id)).toHaveLength(1);
    const sent = engine.adapter.sent.map((s) => s.text);
    expect(sent.filter((text) => text === HANDOFF_NUDGE_ACCOUNT)).toHaveLength(1);
    expect(sent).not.toContain(HANDOFF_NUDGE);
    expect(listSessions(engine.store.db, workstream.id).map((s) => s.accountId)).toEqual([
      engine.project.accountId,
      fallback.id,
    ]);
    expect(engine.adapter.prompts[1]?.prompt).toContain('Next action: Write the second file');
    expect(engine.usageReports.map((r) => r.report.utilization)).toEqual([0.96, 0.97]);
  });

  it('asks instead of moving the project to a fallback that cannot run a task’s chosen model', async () => {
    engine = await createTestEngine({
      Alpha: [
        [
          {
            do: 'rate_limit',
            status: 'allowed_warning',
            resetsInSeconds: 3600,
            utilization: 0.96,
            limitType: 'five_hour',
          },
          write('src/api/b.txt'),
          commit('op-usage-0003', ['src/api/b.txt']),
          turn,
        ],
      ],
    });
    const fallback = seedAccount(engine.store, {
      kind: 'claude_subscription',
      label: 'Second plan',
    });
    engine.state.write((ctx) => {
      patchAccount(ctx, fallback.id, { expectedIdentity: 'second@example.com' });
      patchProject(ctx, engine.project.id, { fallbackAccountId: fallback.id });
      // The fallback lists one model, and not the one the task names.
      replaceAccountModels(ctx, fallback.id, [
        {
          model: 'claude-haiku-5',
          family: null,
          launchId: 'claude-haiku-5',
          efforts: [],
          inputPrice: null,
          outputPrice: null,
        },
      ]);
    });
    const { task, workstream } = engine.addTask('Alpha');
    const chosen = { kind: 'model', model: 'claude-sonnet-5-5' } as const;
    // A task that has not started names the model too: the move would hold nothing of it, so it is not asked about.
    const parked = engine.state.write((ctx) => {
      patchTask(ctx, task.id, { modelSetting: chosen });
      const waiting = insertTask(ctx, engine.project.id, {
        title: 'Parked',
        acceptanceCriteria: ['it works'],
        areas: ['api'],
      });
      return patchTask(ctx, waiting.id, { modelSetting: chosen });
    });
    engine.launch(workstream.id);
    await engine.runner.idle();
    const ask = listInbox(engine.store.db, { states: ['OPEN'] }).find((c) =>
      c.title.includes('cannot run claude-sonnet-5-5'),
    );
    expect(ask?.body).not.toContain(parked.title);
    expect(ask?.options.map((o) => o.label)).toEqual([
      expect.stringMatching(/^Move to Second plan.* anyway$/),
      'Clear the model on those tasks and move',
      'Later',
    ]);
    expect(engine.state.db.select().from(schema.projects).get()?.accountId).toBe(
      engine.project.accountId,
    );
    if (!ask) throw new Error('no card');
    engine.inbox.answer(ask.id, { choice: 'Clear the model on those tasks and move' });
    expect(getTask(engine.store.db, task.id).modelSetting).toBeNull();
    expect(getTask(engine.store.db, parked.id).modelSetting).toEqual(chosen);
    expect(engine.state.db.select().from(schema.projects).get()?.accountId).toBe(fallback.id);
  });
});
