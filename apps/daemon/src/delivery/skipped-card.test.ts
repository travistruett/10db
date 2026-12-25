import {
  BuilderOwns,
  CARD_NO_PUSH,
  InboxState,
  mintId,
  SkipKind,
  SkipSource,
  TaskStatus,
  Urgency,
} from '@10db/contracts';
import {
  createTestStore,
  insertSession,
  insertTask,
  insertWorkstream,
  listInbox,
  type Json,
  recordDoubtBlocked,
  recordSkip,
  schema,
  setTaskStatus,
  updateInboxItem,
} from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { BY_ANSWER, CardTier, createInboxService, decidedByBuilder, flagCard } from '../inbox';
import { silentLogger } from '../log';
import {
  closeFinishedSkippedCards,
  closeSkippedCardsThatTell,
  raiseSkippedCard,
  runSkippedCalls,
  SkippedChoice,
} from './skipped-card';

let close: () => void = () => undefined;
afterEach(() => {
  close();
});

describe('the skipped-calls item of a run', () => {
  it('rides on the failed card of a failed run rather than making a second one, and closes with its task', async () => {
    const world = createTestStore();
    close = world.close;
    const state = createStateStore(world.store, createEventBus());
    const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
    const { project, task, workstream } = seedWorkstream(world.store);
    world.store.write((ctx) => {
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'FAILED' })
        .where(eq(schema.workstreams.id, workstream.id))
        .run();
      recordSkip(ctx, {
        workstreamId: workstream.id,
        sessionId: null,
        toolName: 'WebFetch',
        toolUseId: 'toolu_1',
        callKey: 'call-1',
        summary: 'fetch https://example.com',
        kind: SkipKind.WebOrMcp,
        limit: null,
        reason: 'the web is off',
        source: SkipSource.AutoMode,
      });
      for (let n = 0; n < 30; n += 1)
        recordSkip(ctx, {
          workstreamId: workstream.id,
          sessionId: null,
          toolName: 'WebFetch',
          toolUseId: `toolu_more_${String(n)}`,
          callKey: `call-more-${String(n)}`,
          summary: `fetch https://example.com/a/page/with/a/long/path/${String(n)}.html`,
          kind: SkipKind.WebOrMcp,
          limit: null,
          reason: 'the web is off',
          source: SkipSource.AutoMode,
        });
    });
    const failed = inbox.flag({
      projectId: project.id,
      workstreamId: workstream.id,
      tier: CardTier.Ask,
      urgency: 'high',
      closesWhen: BY_ANSWER,
      decision: decidedByBuilder(BuilderOwns.OutOfMoves),
      // A card raised before cards carried a marker: only its title says what it is.
      title: `Task failed: ${task.title}`,
      body: 'The gate failed 4 times',
    });

    await raiseSkippedCard(
      {
        state,
        git: { head: () => Promise.resolve('abc'), changedFilesSince: () => Promise.resolve([]) },
        log: silentLogger,
      },
      workstream.id,
    );

    const open = listInbox(world.store.db, { states: [InboxState.Open] });
    expect(open.map((i) => i.id)).toEqual([failed.id]);
    expect(open[0]?.body).toContain('The gate failed 4 times');
    expect(open[0]?.body).toContain('fetch https://example.com');
    // Run These Now approves every call listed, so a long list is never cut.
    expect(open[0]?.body).toContain('/29.html');
    // The calls are drawn above the answers as a block of their own, each whole, under the failure, so none
    // folds out of sight with the body.
    const block = open[0]?.detail?.['blockRows'];
    expect(Array.isArray(block) ? block.length : 0).toBe(31);
    expect(open[0]?.detail?.['blockHead']).toBe('The gate failed 4 times');
    expect(open[0]?.options.map((o) => o.label)).toEqual([
      SkippedChoice.RunTheseNow,
      SkippedChoice.Dismiss,
    ]);

    // A skip reported late lists the run again whole, over one Run these now.
    world.store.write((ctx) => {
      recordSkip(ctx, {
        workstreamId: workstream.id,
        sessionId: null,
        toolName: 'WebFetch',
        toolUseId: 'toolu_late',
        callKey: 'call-late',
        summary: 'fetch https://example.com/late',
        kind: SkipKind.WebOrMcp,
        limit: null,
        reason: 'the web is off',
        source: SkipSource.AutoMode,
      });
    });
    await raiseSkippedCard(
      {
        state,
        git: { head: () => Promise.resolve('abc'), changedFilesSince: () => Promise.resolve([]) },
        log: silentLogger,
      },
      workstream.id,
    );
    const [relisted] = listInbox(world.store.db, { states: [InboxState.Open] });
    const rows = relisted?.detail?.['blockRows'];
    expect(Array.isArray(rows) ? rows.length : 0).toBe(32);
    expect(relisted?.body.split('/29.html')).toHaveLength(2);
    expect(relisted?.options.map((o) => o.label)).toEqual([
      SkippedChoice.RunTheseNow,
      SkippedChoice.Dismiss,
    ]);

    // A card listed before its head was kept holds that listing in its body; it is not said again.
    world.store.write((ctx) => {
      updateInboxItem(ctx, relisted?.id ?? mintId('InboxItem'), {
        detail: { skippedRun: workstream.id, skipIds: [] },
      });
    });
    for (const id of ['toolu_old_1', 'toolu_old_2']) {
      world.store.write((ctx) => {
        recordSkip(ctx, {
          workstreamId: workstream.id,
          sessionId: null,
          toolName: 'WebFetch',
          toolUseId: id,
          callKey: id,
          summary: `fetch https://example.com/${id}`,
          kind: SkipKind.WebOrMcp,
          limit: null,
          reason: 'the web is off',
          source: SkipSource.AutoMode,
        });
      });
      await raiseSkippedCard(
        {
          state,
          git: { head: () => Promise.resolve('abc'), changedFilesSince: () => Promise.resolve([]) },
          log: silentLogger,
        },
        workstream.id,
      );
    }
    const [again] = listInbox(world.store.db, { states: [InboxState.Open] });
    for (const path of ['/29.html', '/toolu_old_1', '/toolu_old_2'])
      expect(again?.body.split(path)).toHaveLength(2);

    expect(closeFinishedSkippedCards(world.store.db, inbox)).toBe(0);
    world.store.write((ctx) => {
      setTaskStatus(ctx, task.id, TaskStatus.Done);
    });
    // A done task's calls nobody ran are in its drawer, which offers Run These Now.
    expect(closeFinishedSkippedCards(world.store.db, inbox)).toBe(1);
    expect(listInbox(world.store.db, { states: [InboxState.Open] })).toEqual([]);
  });

  it('raises a card that lists only calls without a push, naming each by its tool and path', async () => {
    const world = createTestStore();
    close = world.close;
    const state = createStateStore(world.store, createEventBus());
    const { workstream } = seedWorkstream(world.store);
    world.store.write((ctx) => {
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'DONE' })
        .where(eq(schema.workstreams.id, workstream.id))
        .run();
      recordSkip(ctx, {
        workstreamId: workstream.id,
        sessionId: null,
        toolName: 'Read',
        toolUseId: 'toolu_1',
        callKey: 'call-1',
        summary: 'Read {"file_path":"/etc/hosts","limit":20,"offset":4}',
        kind: SkipKind.ReadOutside,
        limit: null,
        reason: 'outside the checkout',
        source: SkipSource.AutoMode,
      });
    });

    await raiseSkippedCard(
      {
        state,
        git: { head: () => Promise.resolve('abc'), changedFilesSince: () => Promise.resolve([]) },
        log: silentLogger,
      },
      workstream.id,
    );

    const [card] = listInbox(world.store.db, { states: [InboxState.Open] });
    expect(card?.body).toContain('file_path: /etc/hosts');
    expect(card?.body).toContain('outside the checkout');
    expect(card?.body).not.toContain('"limit"');
    expect(card?.detail?.[CARD_NO_PUSH]).toBe(true);
    expect(card?.detail?.['listsConfig']).toBeUndefined();
    // Nothing waits on the builder: the calls are run from the task's drawer.
    expect(card?.options).toEqual([]);
  });

  it('leaves no card open on a finished task when a doubt its lane needed has nothing to run', async () => {
    const world = createTestStore();
    close = world.close;
    const state = createStateStore(world.store, createEventBus());
    const { task, workstream } = seedWorkstream(world.store);
    world.store.write((ctx) => {
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'DONE' })
        .where(eq(schema.workstreams.id, workstream.id))
        .run();
      setTaskStatus(ctx, task.id, TaskStatus.Done);
      const session = insertSession(ctx, {
        workstreamId: workstream.id,
        provider: 'claude',
        model: 'sonnet',
        effort: 'medium',
        mode: 'managed',
        mcpTokenHash: 'doubt',
      });
      recordSkip(ctx, {
        workstreamId: workstream.id,
        sessionId: session.id,
        toolName: 'Bash',
        toolUseId: 'toolu_1',
        callKey: 'call-1',
        summary: 'a command too long to show',
        summaryCut: true,
        kind: SkipKind.Classifier,
        limit: null,
        reason: "10db's judge wasn't sure",
        source: SkipSource.Guard,
      });
      recordDoubtBlocked(ctx, { workstreamId: workstream.id, sessionId: session.id, reason: 'x' });
    });

    await raiseSkippedCard(
      {
        state,
        git: { head: () => Promise.resolve('abc'), changedFilesSince: () => Promise.resolve([]) },
        log: silentLogger,
      },
      workstream.id,
    );

    expect(listInbox(world.store.db, { states: [InboxState.Open] })).toEqual([]);
  });

  // Value: protects=Run These Now on a task whose stored criteria hold one that only names a process;
  // fails_when=the refusal for authored criteria also parses the copy, so the builder's approval throws;
  // why_new=escaped bug found in review; no_claim=the follow-up's run
  it('copies a stored process criterion into the follow-up', () => {
    const world = createTestStore();
    close = world.close;
    const { project } = seedWorkstream(world.store);
    const process = 'Run the related checks, type checks, lint and independent review';
    const follow = world.store.write((ctx) => {
      const task = insertTask(ctx, project.id, {
        title: 'Beta',
        acceptanceCriteria: [process],
        areas: ['api'],
      });
      const source = insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'FAILED' })
        .where(eq(schema.workstreams.id, source.id))
        .run();
      recordSkip(ctx, {
        workstreamId: source.id,
        sessionId: null,
        toolName: 'WebFetch',
        toolUseId: 'toolu_1',
        callKey: 'call-1',
        summary: 'fetch https://example.com',
        kind: SkipKind.WebOrMcp,
        limit: null,
        reason: 'the web is off',
        source: SkipSource.AutoMode,
      });
      return runSkippedCalls(ctx, source.id);
    }).value;
    expect(follow.acceptanceCriteria).toContain(process);
  });
});

describe('the start sweep over skipped cards an earlier daemon left open', () => {
  // Value: protects=an old open skipped card that only tells is closed at start while one that asks the builder stays;
  // fails_when=the sweep closes a listing with a doubt or a config, or leaves one that only tells;
  // why_new=core: what reaches the builder; no_claim=the cards a new run raises.
  it('closes the ones that only tell, keeps the ones that ask, and a second start changes nothing', () => {
    const world = createTestStore();
    close = world.close;
    const state = createStateStore(world.store, createEventBus());
    const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
    const { project, workstream } = seedWorkstream(world.store);
    const other = (title: string) => {
      const task = world.store.write((ctx) =>
        insertTask(ctx, project.id, { title, acceptanceCriteria: ['x'], areas: ['api'] }),
      ).value;
      return world.store.write((ctx) =>
        insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
      ).value;
    };
    const doubted = other('Doubted');
    const skip = (workstreamId: typeof workstream.id) =>
      world.store.write((ctx) => {
        const session = insertSession(ctx, {
          workstreamId,
          provider: 'claude',
          model: 'sonnet',
          effort: 'medium',
          mode: 'managed',
          mcpTokenHash: `h-${workstreamId}`,
        });
        const recorded = recordSkip(ctx, {
          workstreamId,
          sessionId: session.id,
          toolName: 'Bash',
          toolUseId: `t-${workstreamId}`,
          callKey: `c-${workstreamId}`,
          summary: 'a call',
          kind: SkipKind.Classifier,
          limit: null,
          reason: 'unsure',
          source: SkipSource.Guard,
        });
        return { session, recorded };
      }).value;
    const told = skip(workstream.id);
    const asked = skip(doubted.id);
    world.store.write((ctx) => {
      recordDoubtBlocked(ctx, {
        workstreamId: doubted.id,
        sessionId: asked.session.id,
        reason: 'x',
      });
    });
    const old = (key: string, title: string, detail: Record<string, Json>) =>
      state.write((ctx) =>
        flagCard(ctx, {
          projectId: project.id,
          tier: CardTier.Ask,
          urgency: Urgency.Normal,
          closesWhen: BY_ANSWER,
          decision: decidedByBuilder(BuilderOwns.Guardrails),
          workstreamId: null,
          title,
          body: 'old format',
          foldKey: key,
          detail,
          brief: { happened: 'a', yours: 'b', did: ['c'], ifLeft: 'd' },
        }),
      );
    const listing = (
      id: typeof workstream.id,
      skipId: string | null,
      extra: Record<string, Json> = {},
    ) => ({
      skippedRun: id,
      skipIds: skipId === null ? [] : [skipId],
      ...extra,
    });
    const tells = old(
      'skipped:a',
      'Skipped while you were away: One',
      listing(workstream.id, told.recorded),
    );
    const doubt = old(
      'skipped:b',
      'Skipped while you were away: Two',
      listing(doubted.id, asked.recorded),
    );
    const config = old(
      'skipped:c',
      'Skipped while you were away: Three',
      listing(workstream.id, told.recorded, { listsConfig: true }),
    );

    expect(closeSkippedCardsThatTell(world.store.db, inbox)).toBe(1);
    const stillOpen = listInbox(world.store.db, { states: [InboxState.Open] }).map((i) => i.id);
    expect(stillOpen.sort()).toEqual([doubt.id, config.id].sort());
    expect(stillOpen).not.toContain(tells.id);
    expect(closeSkippedCardsThatTell(world.store.db, inbox)).toBe(0);
  });
});
