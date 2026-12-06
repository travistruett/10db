import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ClaimKind, RoutedBy, type WorkstreamId } from '@10db/contracts';
import {
  activeClaims,
  claimConflict,
  getTaskStartDirt,
  getWorkstream,
  insertPerson,
  listInbox,
  listSessions,
  setInboxRecipients,
  setRoutingRules,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTestEngine,
  routeQuestionsAway,
  triageHeld,
  waitOnQuestion,
  type TestEngine,
} from '../../test/engine';
import { waitFor } from '../../test/fixtures';
import type { FakeScriptBook } from '../sessions';

type FakeStep = FakeScriptBook[string][number][number];

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

const ws = (id: WorkstreamId) => getWorkstream(engine.store.db, id);
const turn: FakeStep = { do: 'turn_complete' };

/** Holds a session where a question would, until the test says the answer came. */
const waits: FakeStep = { do: 'await_signal', name: 'answered' };
/** Mark and Ana, with an area route for `category` on the `api` area that the engine's tasks claim. */
function routeTo(category: string, handles: ('mark' | 'ana')[], areaScoped = true) {
  const person = (handle: string, name: string, userId: string) =>
    engine.store.write((ctx) =>
      insertPerson(ctx, {
        handle,
        name,
        slack: [{ teamId: 'T1', userId, sendMode: 'review', dailyLimit: 10 }],
      }),
    ).value;
  const people = { mark: person('mark', 'Mark', 'U1'), ana: person('ana', 'Ana', 'U2') };
  engine.store.write((ctx) =>
    setRoutingRules(ctx, engine.project.id, {
      rules: handles.map((h) => ({
        category: category as 'product',
        area: areaScoped ? 'api' : null,
        personId: people[h].id,
      })),
    }),
  );
}

const oneAsk = (...first: FakeStep[]): FakeScriptBook => ({ Alpha: [[...first, turn], [turn]] });

describe('a question routed to someone else', () => {
  it('parks the session at once, and the answer requeues it with the answer in its prompt', async () => {
    engine = await createTestEngine(oneAsk(waits));
    routeTo('product', ['mark']);
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const { item: card } = await waitOnQuestion(engine, workstream.id, 'product');
    await engine.runner.idle();

    expect(card.assignees).toEqual(['mark']);
    expect(ws(workstream.id)).toMatchObject({
      state: 'WAITING_HUMAN',
      currentSessionId: null,
      nextAction: { kind: 'answer', inboxId: card.id },
    });
    engine.inbox.answer(card.id, { choice: 'Yes' });
    expect(ws(workstream.id).state).toBe('QUEUED');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.adapter.prompts[1]?.prompt).toContain('Answer: Yes');
  });

  it('parks a session already waiting on a card triage has yet to route when it asks a second, routed question', async () => {
    engine = await createTestEngine(oneAsk(waits), {}, {}, triageHeld());
    routeQuestionsAway(engine);
    const { task, workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const { item: first } = await waitOnQuestion(engine, workstream.id);
    expect(ws(workstream.id).currentSessionId).not.toBeNull();
    const session = await waitFor(() => listSessions(engine.store.db, workstream.id)[0]);
    const observer = engine.live.get(session.id)?.observer;
    const { item: second } = engine.inbox.ask({
      projectId: engine.project.id,
      workstreamId: workstream.id,
      sessionId: session.id,
      kind: 'question',
      title: 'Another?',
      body: '',
      options: [
        { label: 'A', description: '' },
        { label: 'B', description: '' },
      ],
      recommendation: null,
      category: 'product',
      urgency: 'normal',
      detail: null,
      signal: new AbortController().signal,
    });
    // Triage is held for this one too, so the builder sends it to the stakeholder.
    engine.state.write((ctx) =>
      setInboxRecipients(ctx, second.id, {
        assignees: ['stakeholder'],
        routedBy: RoutedBy.Builder,
        suggestion: null,
      }),
    );
    observer?.onWaitStart(second);
    await engine.runner.idle();

    expect(ws(workstream.id)).toMatchObject({
      state: 'WAITING_HUMAN',
      currentSessionId: null,
      nextAction: { kind: 'answer', inboxId: first.id },
    });
    expect(task.id).toBe(ws(workstream.id).taskId);
    engine.inbox.answer(first.id, { choice: 'Yes' });
    expect(ws(workstream.id).state).toBe('QUEUED');
    engine.inbox.answer(second.id, { choice: 'A' });
    expect(ws(workstream.id).state).toBe('QUEUED');
  });
});

describe('Runner.parkFor', () => {
  it('parks a live session waiting on a card triage has yet to route', async () => {
    engine = await createTestEngine(oneAsk(waits), {}, {}, triageHeld());
    routeQuestionsAway(engine);
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const { item: card } = await waitOnQuestion(engine, workstream.id, 'product');
    expect(ws(workstream.id).currentSessionId).not.toBeNull();
    engine.runner.parkFor(card.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({
      state: 'WAITING_HUMAN',
      currentSessionId: null,
      nextAction: { kind: 'answer', inboxId: card.id },
    });
  });
});

describe('a question the judge routes after the lane asked', () => {
  it('parks the session once triage sends the card to someone else', async () => {
    engine = await createTestEngine(
      oneAsk(waits),
      {},
      {},
      {
        openRouter: {
          fetch: () =>
            Promise.resolve(
              new Response(
                JSON.stringify({
                  model: 'typesafe/jev-1.13',
                  answers: {
                    decision: {
                      type: 'choice',
                      choice: 'category:product',
                      confidence: 0.9,
                      probabilities: { 'category:product': 0.95, nobody: 0.05 },
                    },
                  },
                  usage: { cost: 0 },
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
              ),
            ),
        },
      },
    );
    routeTo('product', ['mark'], false);
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const { item: card } = await waitOnQuestion(engine, workstream.id, 'product');
    await waitFor(() => (ws(workstream.id).currentSessionId === null ? true : undefined));
    expect(listInbox(engine.store.db, {}).find((c) => c.id === card.id)).toMatchObject({
      routedBy: 'judge',
      assignees: ['mark'],
    });
    expect(ws(workstream.id)).toMatchObject({
      state: 'WAITING_HUMAN',
      nextAction: { kind: 'answer', inboxId: card.id },
    });
  });
});

describe('a task cancelled while its question waits for triage', () => {
  it('cancels the card, and the judge answering later only leaves pending', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    engine = await createTestEngine(
      oneAsk(waits),
      {},
      {},
      {
        openRouter: {
          fetch: async () => {
            await gate;
            return new Response(
              JSON.stringify({
                model: 'typesafe/jev-1.13',
                answers: {
                  decision: {
                    type: 'choice',
                    choice: 'category:product',
                    confidence: 0.9,
                    probabilities: { 'category:product': 0.95, nobody: 0.05 },
                  },
                },
                usage: { cost: 0 },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          },
        },
      },
    );
    routeTo('product', ['mark'], false);
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const { item: card } = await waitOnQuestion(engine, workstream.id, 'product');
    expect(card.routedBy).toBe('triage_pending');

    await engine.runner.cancel(workstream.id);
    const cancelled = listInbox(engine.store.db, {}).find((c) => c.id === card.id);
    expect(cancelled?.state).toBe('CANCELLED');

    release();
    await waitFor(() => {
      const now = listInbox(engine.store.db, {}).find((c) => c.id === card.id);
      return now?.routedBy === 'triage_pending' ? undefined : now;
    });
    const after = listInbox(engine.store.db, {}).find((c) => c.id === card.id);
    expect(after).toMatchObject({ state: 'CANCELLED', routedBy: 'builder', assignees: ['me'] });
  });
});

describe('a task waiting on a person', () => {
  it('lets go of clean claims for another task, keeps claims over its own edits, and asks again on the answer', async () => {
    engine = await createTestEngine({
      Alpha: [[waits, turn], [turn]],
      Gamma: [[waits, turn], [turn]],
    });
    routeTo('product', ['mark'], false);
    const alpha = engine.addTask('Alpha');
    const gamma = engine.addTask('Gamma', ['ui']);
    engine.launch(alpha.workstream.id);
    engine.launch(gamma.workstream.id);
    // Once the run has recorded the checkout as it was, Gamma writes a file under its claim and asks.
    await waitFor(() => getTaskStartDirt(engine.store.db, gamma.task.id) !== null);
    mkdirSync(join(engine.repoPath, 'src/ui'), { recursive: true });
    writeFileSync(join(engine.repoPath, 'src/ui/draft.ts'), 'wip');
    await waitOnQuestion(engine, gamma.workstream.id, 'product');
    await waitFor(() => ws(gamma.workstream.id).state === 'WAITING_HUMAN');
    // Alpha asks the same question, which is the one card, after Gamma's claims were weighed.
    const { item: card } = await waitOnQuestion(engine, alpha.workstream.id, 'product');
    await engine.runner.idle();

    await waitFor(() => activeClaims(engine.store.db, alpha.workstream.id).length === 0);
    // Gamma's uncommitted file sits in its claim: it stays held, so nothing can touch or commit it.
    expect(activeClaims(engine.store.db, gamma.workstream.id)).toHaveLength(1);
    const beta = engine.addTask('Beta');
    const ask = (name: string, workstreamId: WorkstreamId) => ({
      projectId: engine.project.id,
      workstreamId,
      requests: [{ kind: ClaimKind.Area, name }],
    });
    expect(claimConflict(engine.store.db, ask('ui', beta.workstream.id))).toMatchObject({
      heldBy: gamma.workstream.id,
    });
    expect(claimConflict(engine.store.db, ask('api', beta.workstream.id))).toBeNull();

    // Beta takes the area; the answer queues Alpha, which then waits for it like any queued task.
    engine.launch(beta.workstream.id);
    engine.inbox.answer(card.id, { choice: 'Yes' });
    expect(ws(alpha.workstream.id).state).toBe('QUEUED');
    expect(claimConflict(engine.store.db, ask('api', alpha.workstream.id))).toMatchObject({
      name: 'api',
      heldBy: beta.workstream.id,
    });
  });
});
