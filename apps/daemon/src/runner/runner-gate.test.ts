import { createDeliveryJobs, workstreamChanges } from '../delivery';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  AppUrl,
  AreaRole,
  ConflictError,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  Delivery,
  type BatchId,
  CardType,
  ExternalKind,
  InboxAnswerRefused,
  isCardType,
  linearLoopKey,
  mintId,
  Answerer,
  type WorkstreamId,
} from '@10db/contracts';
import {
  activeClaims,
  countLanes,
  findDocument,
  getAttachmentRevision,
  getTask,
  getWorkstreamRow,
  insertBatch,
  insertChat,
  insertConversation,
  insertInboxItem,
  insertTask,
  listEventsAfter,
  listEvidence,
  listInbox,
  listSessions,
  listWorkstreams,
  patchProject,
  patchWorkstream,
  setAppSetting,
  transitionBatch,
  transitionWorkstream,
  updateInboxItem,
  upsertTaskContext,
} from '@10db/db';
import { assert, describe, expect, it } from 'vitest';
import { createEventBus } from '../events';
import { createFolderHold } from '../folder-hold';
import { parkOnClaim, recordBreak } from '../mcp';
import { createQueueWaits, createScheduler } from '../scheduler';
import { GATE_FILES_POLL_MS } from './gate-foreign-hold';
import { insertPlannedWorkstream, planForStart } from '../team';
import { recoverOnStartup, systemProcesses } from '../recovery';
import { DEFAULT_RUNNER_LIMITS } from '../runner';
import { createGit, type Git } from '../git';
import { silentLogger } from '../log';
import type { FakeScriptBook } from '../sessions';
import { handoffArgs, isolatedGitEnv, waitFor } from '../../test/fixtures';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { bundleJson, inlineBodies, parseBundle } from '../../test/plan-bundle-fixture';
import { importBundle, planImportChanges } from '../plan-record';
import { write, commit, turn, runnerScenario } from '../../test/runner-scenario';

let engine: TestEngine;
const { ws, transitions } = runnerScenario(() => engine);

describe('without a gate command', () => {
  const approve = (opId: string) => ({
    do: 'mcp' as const,
    tool: 'complete_step',
    args: { opId, summary: 'Looks right.', verdict: 'approve' },
  });
  const implement = (opId: string) => [
    write('src/api/a.txt', opId),
    commit(opId, ['src/api/a.txt']),
    turn,
  ];
  const checkCards = () => listInbox(engine.store.db, {}).filter((i) => i.kind === 'check');
  const openChecks = () => checkCards().filter((i) => i.state === 'OPEN');
  const recover = () =>
    recoverOnStartup({
      state: engine.state,
      inbox: engine.inbox,
      git: createGit(),
      processes: systemProcesses,
      jobs: createDeliveryJobs(silentLogger),
      clock: engine.clock,
      maxRecoveryAttempts: 3,
      logger: silentLogger,
    });

  /** Runs the lane to wherever it stops; a workstream that waits stays HELD. */
  const runToWait = async (id: Parameters<typeof ws>[0]) => {
    engine.launch(id);
    await engine.runner.idle();
  };

  const expectWaitingForTheBuilder = (
    id: Parameters<typeof ws>[0],
    title: string,
    commits: number,
  ) => {
    const [card] = openChecks();
    expect(openChecks()).toHaveLength(1);
    expect(ws(id)).toMatchObject({
      state: 'HELD',
      currentSessionId: null,
      nextAction: { kind: 'builder_review', inboxId: card?.id },
    });
    expect(card).toMatchObject({
      kind: 'check',
      title: `Ready for you to check: ${title}`,
      options: [{ label: 'approve' }, { label: 'send_back' }],
      targets: [{ workstreamId: id }],
    });
    const row = getWorkstreamRow(engine.store.db, id);
    expect(card?.detail).toMatchObject({ workstreamId: id, baseHead: row.baseHead });
    const detail = card?.detail ?? {};
    const head = detail['head'];
    expect(typeof head === 'string' && /^[0-9a-f]{40}$/.test(head)).toBe(true);
    expect(detail['commits']).toHaveLength(commits);
    // The task still owns its areas, and no lane is held: no lease, no live runner.
    expect(activeClaims(engine.store.db, id).length).toBeGreaterThan(0);
    expect(row.leaseOwner).toBeNull();
    expect(engine.runner.isRunning(id)).toBe(false);
    expect(listEvidence(engine.store.db, id)).toEqual([]);
  };

  const neverDone = (id: Parameters<typeof ws>[0], taskId: Parameters<typeof getTask>[1]) => {
    expect(ws(id).state).not.toBe('DONE');
    expect(getTask(engine.store.db, taskId).status).not.toBe('done');
    expect(listInbox(engine.store.db, {}).filter((i) => i.kind === 'review')).toEqual([]);
  };

  /** The last step without a gate waits for the builder, with one check card and no lane held. */
  const waitsForTheBuilder = (id: Parameters<typeof ws>[0], task: ReturnType<typeof getTask>) => {
    expectWaitingForTheBuilder(id, 'Alpha', 1);
    expect(countLanes(engine.store.db).byProject.get(task.projectId) ?? 0).toBe(0);
    expect(openChecks()[0]?.body).toBe(
      '1 commit is ready. Land it if it looks right, or send it back with a note.',
    );
    neverDone(id, task.id);
  };

  // A task of a Linear issue, filed after the project's loop setting when it has one: a run says at its start
  // whether it is a loop run.
  const addLinearTask = (inLoop: boolean) => {
    if (inLoop)
      engine.state.write((ctx) => {
        setAppSetting(ctx, linearLoopKey(engine.project.id), {
          linearProjectId: 'lp-1',
          name: 'Loop',
        });
      });
    return engine.state.write((ctx) => {
      const task = insertTask(ctx, engine.project.id, {
        title: 'Alpha',
        acceptanceCriteria: ['it works'],
        areas: ['api'],
        rigor: 'standard',
        external: {
          kind: ExternalKind.Linear,
          id: 'AMP-1',
          issueId: 'issue-1',
          url: 'https://linear.app/ampsio/issue/AMP-1',
        },
      });
      return {
        task,
        workstream: insertPlannedWorkstream(ctx, task.id, planForStart(ctx.tx, task.id), null),
      };
    });
  };

  it('a no-gate loop run lands after its own steps with no card, unless it changes a guardrail file; a run outside the loop waits', async () => {
    const guarded = [
      write('.github/workflows/ci.yml', 'name: ci'),
      commit('op-nogate-0072', ['.github/workflows/ci.yml']),
      turn,
    ];
    const cases = [
      { name: 'loop', inLoop: true, steps: implement('op-nogate-0071'), landed: true },
      { name: 'guardrail', inLoop: true, steps: guarded, landed: false },
      { name: 'no loop', inLoop: false, steps: implement('op-nogate-0073'), landed: false },
    ];
    for (const [i, { name, inLoop, steps, landed }] of cases.entries()) {
      // The last engine is closed after the test; each earlier one is closed before the next starts.
      if (i > 0) await engine.close();
      engine = await createTestEngine(
        { Alpha: [steps, [approve(`op-${name.replace(' ', '')}-review`), turn]] },
        {
          gateCommand: null,
          areas: [{ name: 'api', globs: ['src/api/**', '.github/**'] }],
        },
      );
      const { task, workstream } = addLinearTask(inLoop);
      await runToWait(workstream.id);
      await runToWait(workstream.id);
      if (landed) {
        expect(ws(workstream.id).state, name).toBe('DONE');
        expect(getTask(engine.store.db, task.id).status, name).toBe('done');
        expect(listInbox(engine.store.db, {}), name).toEqual([]);
      } else {
        expect(ws(workstream.id).state, name).toBe('HELD');
        expect(openChecks(), name).toHaveLength(1);
        neverDone(workstream.id, task.id);
      }
    }
  });

  it('a middle step advances without evidence, and a review step that is the last waits for the builder', async () => {
    engine = await createTestEngine(
      { Alpha: [implement('op-nogate-0001'), [approve('op-nogate-0002'), turn]] },
      { gateCommand: null },
    );
    const { task, workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'standard' });
    await runToWait(workstream.id);
    expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', stepIndex: 1 });
    expect(ws(workstream.id).nextAction).toEqual({ kind: 'start' });
    expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
    expect(transitions(workstream.id).at(-1)).toBe('VERIFYING->QUEUED');
    const advance = listEventsAfter(engine.store.db, 0, 1000)
      .filter((e) => e.type === 'workstream.changed' && e.entityId === workstream.id)
      .at(-1);
    expect(advance?.data['reason']).toMatch(/^no gate command; next: /);
    expect(checkCards()).toEqual([]);

    await runToWait(workstream.id);
    waitsForTheBuilder(workstream.id, task);
  });

  it('an implement step that is the last waits for the builder, and an answer to another card targeting it, given live or redelivered by recovery, or a restart, leaves it HELD with one card and the same next action', async () => {
    engine = await createTestEngine(
      { Alpha: [implement('op-nogate-0051')] },
      { gateCommand: null },
    );
    const { task, workstream } = engine.addTask('Alpha');
    await runToWait(workstream.id);
    waitsForTheBuilder(workstream.id, task);
    const before = ws(workstream.id);
    const sessions = engine.adapter.prompts.length;
    const stillWaiting = () => {
      expect(ws(workstream.id)).toMatchObject({
        state: 'HELD',
        nextAction: before.nextAction,
      });
      expect(engine.adapter.prompts).toHaveLength(sessions);
      expect(openChecks()).toHaveLength(1);
      neverDone(workstream.id, task.id);
    };
    for (const { kind, choice } of [
      { kind: 'permission' as const, choice: 'allow_once' },
      { kind: 'question' as const, choice: 'Yes' },
    ]) {
      // The step ended before the builder answered this card, so no waiter is left for it.
      const other = engine.state.write((ctx) =>
        insertInboxItem(ctx, {
          projectId: task.projectId,
          kind,
          title: 'Late question',
          body: 'Asked before the step ended',
          options: [{ label: choice, description: '' }],
          recommendation: null,
          category: 'product',
          urgency: 'normal',
          detail: null,
          foldKey: null,
          targets: [{ workstreamId: workstream.id, sessionId: null }],
        }),
      );
      engine.inbox.answer(other.id, { choice });
      stillWaiting();
    }
    // Answered, but the daemon stopped before the answer reached its target.
    engine.state.write((ctx) => {
      const item = insertInboxItem(ctx, {
        projectId: task.projectId,
        kind: 'permission',
        title: 'Late permission',
        body: 'Asked before the step ended',
        options: [{ label: 'allow_once', description: '' }],
        recommendation: null,
        category: 'product',
        urgency: 'normal',
        detail: null,
        foldKey: null,
        targets: [{ workstreamId: workstream.id, sessionId: null }],
      });
      updateInboxItem(ctx, item.id, {
        state: 'ANSWERED',
        answer: { choice: 'allow_once', answerer: Answerer.Builder },
      });
    });
    const report = await recover();
    expect(report.redelivered).toHaveLength(1);
    stillWaiting();

    // Restarts while it waits keep its one card.
    for (let i = 0; i < 2; i += 1) {
      const restart = await recover();
      expect(restart.parked).toEqual([workstream.id]);
      expect(restart.requeued).toEqual([]);
      expect(ws(workstream.id)).toMatchObject({
        state: 'HELD',
        nextAction: before.nextAction,
      });
      expect(openChecks()).toHaveLength(1);
      expect(openChecks()[0]?.id).toBe(
        before.nextAction.kind === 'builder_review' ? before.nextAction.inboxId : null,
      );
    }
    // Nothing verified again, nothing started, nothing completed.
    expect(engine.adapter.prompts).toHaveLength(sessions);
    expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
    neverDone(workstream.id, task.id);
  });

  it('a crash in VERIFYING with no gate raises the card once', async () => {
    engine = await createTestEngine({ Alpha: [[turn]] }, { gateCommand: null });
    const { task, workstream } = engine.addTask('Alpha');
    engine.state.write((ctx) => {
      for (const to of ['STARTING', 'RUNNING'] as const)
        transitionWorkstream(ctx, workstream.id, { to, fence: null });
      transitionWorkstream(ctx, workstream.id, {
        to: 'VERIFYING',
        fence: null,
        patch: { nextAction: { kind: 'verify' } },
      });
    });
    await recover();
    expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', nextAction: { kind: 'verify' } });
    expect(checkCards()).toEqual([]);
    await runToWait(workstream.id);
    expect(ws(workstream.id).state).toBe('HELD');
    expect(checkCards()).toHaveLength(1);
    await recover();
    await recover();
    expect(checkCards()).toHaveLength(1);
    expect(ws(workstream.id).state).toBe('HELD');
    neverDone(workstream.id, task.id);
  });

  it('a shutdown while the safety net reads the diff adds no review and moves nothing, so the step ends again at the next start', async () => {
    // The read fails as the daemon stops: an unreadable change is what would add a review.
    const git = createGit();
    let reads = 0;
    engine = await createTestEngine(
      { Alpha: [implement('op-nogate-0061')] },
      { gateCommand: null },
      {
        git: {
          ...git,
          diffSince: () => {
            reads += 1;
            void engine.runner.stopAll('shutdown');
            return Promise.reject(new Error('git was stopped'));
          },
        },
      },
    );
    const { task, workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'quick' });
    const stepsBefore = ws(workstream.id).steps;
    await runToWait(workstream.id);
    expect(reads).toBeGreaterThan(0);
    expect(ws(workstream.id)).toMatchObject({
      state: 'VERIFYING',
      nextAction: { kind: 'verify' },
      stepIndex: 0,
    });
    expect(ws(workstream.id).steps.map((s) => s.role)).toEqual(stepsBefore.map((s) => s.role));
    expect(checkCards()).toEqual([]);
    neverDone(workstream.id, task.id);
  });

  describe('answering the check', () => {
    const note = 'Rename the badge prop';
    const answerCheck = (choice: string, withNote?: string) => {
      const [card] = openChecks();
      if (!card) throw new Error('no open check card');
      return engine.inbox.answer(card.id, {
        choice,
        ...(withNote === undefined ? {} : { note: withNote }),
      });
    };
    const waiting = async (op: string, options: Parameters<typeof createTestEngine>[2] = {}) => {
      engine = await createTestEngine(
        { Alpha: [implement(op), [turn], [turn], [turn], [turn], [turn]] },
        { gateCommand: null },
        options,
      );
      const added = engine.addTask('Alpha');
      await runToWait(added.workstream.id);
      return added;
    };
    const doneTransitions = (id: Parameters<typeof ws>[0]) =>
      transitions(id).filter((t) => t.endsWith('->DONE'));
    const reviewCards = () => listInbox(engine.store.db, {}).filter((i) => i.kind === 'review');
    /** The runner's own entry points, called as the inbox calls them: inside one write. */
    const approveDirect = (id: Parameters<typeof ws>[0]) => {
      engine.state.write((ctx) => engine.runner.approveCheck(ctx, id))();
    };
    const sendBackDirect = (id: Parameters<typeof ws>[0], withNote: string) => {
      engine.state.write((ctx) => engine.runner.sendBack(ctx, id, withNote))();
    };

    it('approve completes with no session started, frees the lane and raises no review card', async () => {
      let freed = 0;
      const { task, workstream } = await waiting('op-check-0001', {
        onLaneFreed: () => {
          freed += 1;
        },
      });
      const sessions = engine.adapter.prompts.length;
      const freedBefore = freed;
      answerCheck('approve');
      // Claims are released and the lane freed in the answer itself, before the runner settles.
      expect(ws(workstream.id).state).toBe('DONE');
      expect(activeClaims(engine.store.db, workstream.id)).toEqual([]);
      expect(freed).toBe(freedBefore + 1);
      expect(reviewCards()).toEqual([]);
      await engine.runner.idle();
      expect(ws(workstream.id)).toMatchObject({ state: 'DONE', currentSessionId: null });
      expect(getTask(engine.store.db, task.id).status).toBe('done');
      expect(activeClaims(engine.store.db, workstream.id)).toEqual([]);
      expect(getWorkstreamRow(engine.store.db, workstream.id).leaseOwner).toBeNull();
      expect(engine.adapter.prompts).toHaveLength(sessions);
      expect(checkCards().map((c) => c.state)).toEqual(['RESOLVED']);
      expect(transitions(workstream.id).slice(-2)).toEqual(['HELD->VERIFYING', 'VERIFYING->DONE']);
      expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
    });

    // Only Approve completes: an unanswered card is covered by the waiting tests above, a send back here.
    it('send back records builder evidence, queues a fix that carries the note and survives restarts, one that finds the fix session mid resume too', async () => {
      const { task, workstream } = await waiting('op-check-0005');
      const before = getWorkstreamRow(engine.store.db, workstream.id);
      answerCheck('send_back', note);
      neverDone(workstream.id, task.id);
      const [evidence] = listEvidence(engine.store.db, workstream.id);
      expect(evidence).toMatchObject({
        kind: 'builder',
        command: null,
        exitCode: null,
        summary: note,
      });
      expect(ws(workstream.id)).toMatchObject({
        state: 'QUEUED',
        currentSessionId: null,
        attempt: before.attempt + 1,
        nextAction: { kind: 'fix', evidenceId: evidence?.id, providerSessionId: null },
      });
      expect(checkCards().map((c) => c.state)).toEqual(['RESOLVED']);
      expect(activeClaims(engine.store.db, workstream.id).length).toBeGreaterThan(0);
      expect(getWorkstreamRow(engine.store.db, workstream.id).leaseOwner).toBeNull();

      // Neither answer can be given again to a workstream already queued after a send back.
      const queued = ws(workstream.id);
      const events = listEventsAfter(engine.store.db, 0, 1000).length;
      expect(() => {
        approveDirect(workstream.id);
      }).toThrow(ConflictError);
      expect(() => {
        sendBackDirect(workstream.id, 'again');
      }).toThrow(ConflictError);
      expect(ws(workstream.id)).toEqual(queued);
      expect(listEvidence(engine.store.db, workstream.id)).toEqual([evidence]);
      expect(listEventsAfter(engine.store.db, 0, 1000)).toHaveLength(events);

      // A restart keeps the note once and the fix queued.
      await recover();
      await recover();
      expect(listEvidence(engine.store.db, workstream.id)).toHaveLength(1);
      expect(ws(workstream.id)).toMatchObject({
        state: 'QUEUED',
        attempt: 1,
        nextAction: queued.nextAction,
      });
      expect(checkCards().map((c) => c.state)).toEqual(['RESOLVED']);

      // A restart that finds the fix session mid resume still gives the next session the note.
      engine.state.write((ctx) => {
        transitionWorkstream(ctx, workstream.id, { to: 'STARTING', fence: null });
        transitionWorkstream(ctx, workstream.id, {
          to: 'RUNNING',
          fence: null,
          patch: { nextAction: { kind: 'resume', providerSessionId: 'p1', reason: 'test' } },
        });
      });
      await recover();
      expect(ws(workstream.id).nextAction).toEqual({
        kind: 'fix',
        evidenceId: evidence?.id,
        providerSessionId: null,
      });

      // The fix prompt carries the note, and the fixed work comes back for a check.
      await runToWait(workstream.id);
      expect(engine.adapter.prompts.at(-1)?.prompt).toContain(
        `The builder sent the work back: ${note}`,
      );
      expect(ws(workstream.id).state).toBe('HELD');
      expect(openChecks()).toHaveLength(1);
      neverDone(workstream.id, task.id);
    });

    it('past maxFixAttempts a send back fails the workstream and keeps the note', async () => {
      const { task, workstream } = await waiting('op-check-0007');
      engine.state.write((ctx) => {
        patchWorkstream(ctx, workstream.id, null, {
          attempt: DEFAULT_RUNNER_LIMITS.maxFixAttempts,
        });
      });
      answerCheck('send_back', note);
      const [evidence] = listEvidence(engine.store.db, workstream.id);
      expect(evidence).toMatchObject({ kind: 'builder', summary: note });
      expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'retry_limit' });
      expect(ws(workstream.id).nextAction.kind).not.toBe('builder_review');
      expect(ws(workstream.id).failureReason).toContain(
        `the retry limit (${String(DEFAULT_RUNNER_LIMITS.maxFixAttempts)}) is used up`,
      );
      expect(ws(workstream.id).failureReason).toContain(note);
      expect(checkCards().map((c) => c.state)).toEqual(['RESOLVED']);
      expect(activeClaims(engine.store.db, workstream.id)).toEqual([]);
      expect(getTask(engine.store.db, task.id).status).not.toBe('done');
      expect(
        listInbox(engine.store.db, {}).filter((i) => isCardType(i, CardType.TaskFailed)),
      ).toHaveLength(1);
    });

    describe('a retry after the limit keeps the note for a fresh session', () => {
      const noGate = { gateCommand: null } as const;
      const exhaust = (workstreamId: Parameters<typeof ws>[0]) => {
        engine.state.write((ctx) => {
          patchWorkstream(ctx, workstreamId, null, {
            attempt: DEFAULT_RUNNER_LIMITS.maxFixAttempts,
          });
        });
        answerCheck('send_back', note);
        // The test clock is frozen: the retry restarts the step later than the note.
        engine.clock.advance(1_000);
        engine.retry(workstreamId);
      };

      it('after a restart that finds the fix session mid resume', async () => {
        engine = await createTestEngine({ Alpha: [implement('op-check-0065')] }, noGate);
        const { workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'quick' });
        await runToWait(workstream.id);
        exhaust(workstream.id);
        const [evidence] = listEvidence(engine.store.db, workstream.id);
        engine.state.write((ctx) => {
          transitionWorkstream(ctx, workstream.id, { to: 'STARTING', fence: null });
          transitionWorkstream(ctx, workstream.id, {
            to: 'RUNNING',
            fence: null,
            patch: { nextAction: { kind: 'resume', providerSessionId: 'p1', reason: 'test' } },
          });
        });
        await recover();
        expect(ws(workstream.id).nextAction).toEqual({
          kind: 'fix',
          evidenceId: evidence?.id,
          providerSessionId: null,
        });
      });
    });

    it('send back without a note, or for a workstream no longer waiting, is refused and changes nothing', async () => {
      const { task, workstream } = await waiting('op-check-0008');
      const before = ws(workstream.id);
      expect(() => answerCheck('send_back')).toThrow(InboxAnswerRefused);
      expect(() => answerCheck('send_back', '   ')).toThrow(InboxAnswerRefused);
      expect(ws(workstream.id)).toEqual(before);
      expect(openChecks()).toHaveLength(1);
      expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
      neverDone(workstream.id, task.id);

      // An answer for a workstream that is no longer waiting is a conflict that leaves the card open.
      engine.state.write((ctx) =>
        transitionWorkstream(ctx, workstream.id, {
          to: 'QUEUED',
          fence: null,
          patch: { nextAction: { kind: 'start' } },
        }),
      );
      expect(() => answerCheck('send_back', note)).toThrow(ConflictError);
      expect(openChecks()).toHaveLength(1);
      expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
    });

    it('answering the same card twice completes once, and a restart closes nothing twice', async () => {
      const { task, workstream } = await waiting('op-check-0009');
      const sessions = engine.adapter.prompts.length;
      const [card] = openChecks();
      answerCheck('approve');
      const done = ws(workstream.id);
      const evidence = listEvidence(engine.store.db, workstream.id);
      const events = listEventsAfter(engine.store.db, 0, 1000).length;
      expect(() =>
        engine.inbox.answer(card?.id ?? mintId('InboxItem'), { choice: 'approve' }),
      ).toThrow(ConflictError);
      expect(() => {
        approveDirect(workstream.id);
      }).toThrow(ConflictError);
      expect(() => {
        sendBackDirect(workstream.id, 'again');
      }).toThrow(ConflictError);
      expect(ws(workstream.id)).toEqual(done);
      expect(listEvidence(engine.store.db, workstream.id)).toEqual(evidence);
      expect(listEventsAfter(engine.store.db, 0, 1000)).toHaveLength(events);
      expect(doneTransitions(workstream.id)).toHaveLength(1);
      expect(getTask(engine.store.db, task.id).status).toBe('done');

      // Restarts leave the approved work done: nothing parked, requeued, started or raised again.
      for (let i = 0; i < 2; i += 1) {
        const report = await recover();
        expect(report.parked).toEqual([]);
        expect(report.requeued).toEqual([]);
      }
      expect(ws(workstream.id).state).toBe('DONE');
      expect(checkCards().map((c) => c.state)).toEqual(['RESOLVED']);
      expect(doneTransitions(workstream.id)).toHaveLength(1);
      expect(getTask(engine.store.db, task.id).status).toBe('done');
      expect(reviewCards()).toEqual([]);
      expect(engine.adapter.prompts).toHaveLength(sessions);
    });

    it('a stale Approve on a card whose work is mid fix is refused and changes nothing', async () => {
      const { task, workstream } = await waiting('op-check-0015');
      // The card is still open although the work was sent back: the state a split write once left.
      sendBackDirect(workstream.id, note);
      const before = ws(workstream.id);
      const [card] = openChecks();
      expect(card).toBeDefined();
      expect(() => answerCheck('approve')).toThrow(ConflictError);
      expect(ws(workstream.id)).toEqual(before);
      expect(getTask(engine.store.db, task.id).status).not.toBe('done');
      expect(openChecks().map((c) => c.id)).toEqual([card?.id]);
    });

    it('send back restarts a single step as running, one attempt on', async () => {
      engine = await createTestEngine(
        { Alpha: [implement('op-check-0024'), implement('op-check-0025')] },
        { gateCommand: null },
      );
      const { workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'quick' });
      await runToWait(workstream.id);
      expect(ws(workstream.id).steps.map((s) => s.status)).toEqual(['done']);
      answerCheck('send_back', note);
      expect(ws(workstream.id).steps.map((s) => [s.status, s.attempts])).toEqual([['running', 1]]);
    });
  });
});

describe("a Light task's review safety net", () => {
  const approve = (opId: string) => ({
    do: 'mcp' as const,
    tool: 'complete_step',
    args: { opId, summary: 'Looks right.', verdict: 'approve' },
  });
  const implement = (opId: string, path = 'src/api/a.txt', content = opId) => [
    write(path, content),
    commit(opId, [path]),
    turn,
  ];
  const step = (id: WorkstreamId, i: number) => ws(id).steps[i];
  const until = async (id: WorkstreamId, done: (state: string) => boolean) => {
    for (let i = 0; i < 10 && !done(ws(id).state); i += 1) {
      engine.launch(id);
      await engine.runner.idle();
    }
  };
  const reasons = (id: WorkstreamId) =>
    listEventsAfter(engine.store.db, 0, 1000)
      .filter((e) => e.type === 'workstream.changed' && e.entityId === id)
      .map((e) => e.data['reason']);

  it('adds a review to a Light task that changes a manifest, and runs it', async () => {
    engine = await createTestEngine({
      Alpha: [
        implement('op-net-0001', 'src/api/package.json', '{}'),
        [approve('op-net-0002'), turn],
      ],
    });
    // The dependencies area is the claim a manifest needs.
    const { workstream } = engine.addTask('Alpha', ['api', 'deps'], [], { flow: 'quick' });
    expect(ws(workstream.id).steps.map((s) => s.role)).toEqual(['implement']);
    await until(workstream.id, (s) => s === 'DONE');
    expect(ws(workstream.id).state).toBe('DONE');
    expect(ws(workstream.id).steps.map((s) => [s.role, s.status])).toEqual([
      ['implement', 'done'],
      ['review', 'done'],
    ]);
    expect(engine.adapter.prompts).toHaveLength(2);
    // The review runs on the Light row's rounds, on the cell of the lowest stronger rigor that reviews.
    expect(step(workstream.id, 1)).toMatchObject({ reviewRounds: 1 });
    // The drawer shows the step's own reason, so it says why the review was added.
    expect(step(workstream.id, 1)?.reason).toMatch(
      /^review added: changes `src\/api\/package\.json`/,
    );
    expect(
      reasons(workstream.id).some(
        (r) =>
          typeof r === 'string' &&
          r.includes('review added: changes `src/api/package.json`') &&
          r.includes('next: review'),
      ),
    ).toBe(true);
  });

  it('adds a QA step to a Light task that edits a frontend file, and none to one that edits Markdown', async () => {
    engine = await createTestEngine({
      Alpha: [
        implement('op-qa-0001', 'src/ui/Page.tsx', 'export {};'),
        [approve('op-qa-0002'), turn],
      ],
      Beta: [implement('op-qa-0003', 'src/ui/notes.md', '# notes')],
      Gamma: [
        implement('op-qa-0004', 'src/ui/Other.tsx', 'export {};'),
        [approve('op-qa-0005'), turn],
        [approve('op-qa-0006'), turn],
      ],
    });
    const frontend = engine.addTask('Alpha', ['ui'], [], { flow: 'quick' }).workstream;
    const docs = engine.addTask('Beta', ['ui'], [], { flow: 'quick' }).workstream;
    const standard = engine.addTask('Gamma', ['ui'], [], { flow: 'standard' }).workstream;
    await until(frontend.id, (s) => s === 'DONE');
    await until(docs.id, (s) => s === 'DONE');
    await until(standard.id, (s) => s === 'DONE');
    // A Standard task's QA runs after its review.
    expect(ws(standard.id).steps.map((s) => [s.role, s.status])).toEqual([
      ['implement', 'done'],
      ['review', 'done'],
      ['qa', 'done'],
    ]);
    expect(ws(frontend.id).steps.map((s) => [s.role, s.status])).toEqual([
      ['implement', 'done'],
      ['qa', 'done'],
    ]);
    expect(step(frontend.id, 1)?.reason).toMatch(
      /^QA added: the change edits the frontend file src\/ui\/Page\.tsx/,
    );
    expect(reasons(frontend.id).some((r) => typeof r === 'string' && r.includes('next: qa'))).toBe(
      true,
    );
    expect(ws(docs.id).steps.map((s) => s.role)).toEqual(['implement']);
  });

  it('adds QA for a reported backend change missing both a before and a story, once', async () => {
    const report = (opId: string) => ({
      do: 'mcp' as const,
      tool: 'report_pages',
      args: { opId, routes: ['/inbox'] },
    });
    const approveQa = approve('op-late-qa');
    engine = await createTestEngine(
      {
        Alpha: [
          [report('op-late-page'), ...implement('op-late-commit')],
          [
            { ...approveQa, args: { ...approveQa.args, noPageStory: 'Needs a file upload.' } },
            turn,
          ],
        ],
        Beta: [
          [report('op-test-page'), ...implement('op-test-commit', 'src/api/tests/test_schema.py')],
        ],
      },
      {
        areas: [
          { name: 'api', globs: ['src/api/**'] },
          { name: 'ui', globs: ['src/ui/**'], role: AreaRole.Page, route: '/inbox' },
        ],
      },
    );
    engine.state.write((ctx) =>
      patchProject(ctx, engine.project.id, { appUrl: AppUrl.parse('http://127.0.0.1:8801') }),
    );
    const visible = engine.addTask('Alpha', ['api'], [], { flow: 'quick' }).workstream;
    const tests = engine.addTask('Beta', ['api'], [], { flow: 'quick' }).workstream;
    await until(visible.id, (s) => s === 'DONE');
    await until(tests.id, (s) => s === 'DONE');
    expect(ws(visible.id).steps.map((s) => [s.role, s.status])).toEqual([
      ['implement', 'done'],
      ['qa', 'done'],
    ]);
    expect(step(visible.id, 1)?.reason).toContain('a reported page has no before picture or story');
    expect(ws(tests.id).steps.map((s) => s.role)).toEqual(['implement']);
  });

  it('runs QA for a UI task and leaves it out when the build changed only Markdown', async () => {
    engine = await createTestEngine({
      Alpha: [implement('op-qa-0011', 'src/ui/a.txt'), [approve('op-qa-0012'), turn]],
      Beta: [implement('op-qa-0013', 'src/ui/notes.md', '# notes')],
    });
    const shown = engine.addTask('Alpha', ['ui'], [], { flow: 'quick', kinds: ['ui'] }).workstream;
    const docs = engine.addTask('Beta', ['ui'], [], { flow: 'quick', kinds: ['ui'] }).workstream;
    expect(ws(shown.id).steps.map((s) => s.role)).toEqual(['implement', 'qa']);
    await until(shown.id, (s) => s === 'DONE');
    await until(docs.id, (s) => s === 'DONE');
    expect(ws(shown.id).steps.map((s) => s.status)).toEqual(['done', 'done']);
    expect(ws(docs.id).steps.map((s) => s.role)).toEqual(['implement']);
    expect(ws(docs.id).state).toBe('DONE');
  });

  it("judges only the task's own commits when the builder commits a migration between them", async () => {
    engine = await createTestEngine({
      Alpha: [
        [
          write('src/api/a.txt'),
          commit('op-net-own-01', ['src/api/a.txt']),
          { do: 'await_signal', name: 'builder-committed' },
          write('src/api/b.txt'),
          commit('op-net-own-02', ['src/api/b.txt']),
          turn,
        ],
      ],
    });
    const repoGit = (...args: string[]) =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    const { workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'quick' });
    engine.launch(workstream.id);
    // The builder commits a migration on the shared branch between the task's two commits.
    // Once the commit tool has answered, so the builder's commit does not race it.
    await waitFor(
      () =>
        engine.adapter.observations.find(
          (o) => o.kind === 'mcp_result' && o.detail['tool'] === 'commit',
        ) ?? undefined,
    );
    mkdirSync(join(engine.repoPath, 'db/migrations'), { recursive: true });
    writeFileSync(join(engine.repoPath, 'db/migrations/0001_theirs.sql'), 'select 1;');
    repoGit('add', 'db/migrations/0001_theirs.sql');
    repoGit('commit', '-q', '-m', 'Builder migration');
    engine.adapter.signal('builder-committed');
    await engine.runner.idle();

    // The task's two commits are on its lane branch; the base has the builder's, then the one landing.
    const builders = repoGit('rev-parse', 'HEAD^');
    expect(repoGit('log', '-1', '--format=%s', builders)).toBe('Builder migration');
    const [first, second] = repoGit(
      'rev-list',
      '--reverse',
      `${builders}..10db/lane/${workstream.id.slice(-8)}`,
    ).split('\n');
    // The builder's migration forces no review of the task's work.
    expect(ws(workstream.id).state).toBe('DONE');
    expect(ws(workstream.id).steps.map((s) => s.role)).toEqual(['implement']);
    const gate = listEvidence(engine.store.db, workstream.id).filter((e) => e.kind === 'gate');
    expect(gate.map((e) => e.commitShas)).toEqual([[first, second]]);
    const changes = await workstreamChanges(
      { db: engine.store.db, git: createGit() },
      workstream.id,
    );
    expect(changes.commits).toEqual([first, second]);
    expect(changes.files.map((f) => f.path)).toEqual(['src/api/a.txt', 'src/api/b.txt']);
    expect(changes.diff).not.toContain('0001_theirs.sql');
  });

  it('ends cancelled, and adds no review, when a cancel lands while the safety net reads the change', async () => {
    const real = createGit();
    let reading = false;
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const git: Git = {
      ...real,
      diffSince: async (...args) => {
        reading = true;
        await gate;
        return real.diffSince(...args);
      },
    };
    engine = await createTestEngine(
      { Alpha: [implement('op-net-0071', 'src/api/package.json', '{}')] },
      {},
      { git },
    );
    const { workstream } = engine.addTask('Alpha', ['api', 'deps'], [], { flow: 'quick' });
    engine.launch(workstream.id);
    await waitFor(() => reading);
    // The cancel waits for the lane, which is held in the read until it is let go.
    const cancelling = engine.runner.cancel(workstream.id);
    release();
    await cancelling;
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('CANCELLED');
    expect(ws(workstream.id).steps.map((s) => s.role)).toEqual(['implement']);
    expect(engine.adapter.prompts).toHaveLength(1);
  });

  // Value: protects=a run whose gate passed still lands when the builder commits on the base during the
  // landing; fails_when=the landing's lost compare-and-swap fails the run instead of landing from the new
  // tip; why_new=git landing (lane landings); no_claim=a base that keeps moving through every retry.
  it("lands a passed run's work from the new tip when the builder commits on the base during the landing", async () => {
    const real = createGit();
    const repoGit = (...args: string[]): string =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    let raced = 0;
    const git: Git = {
      ...real,
      landPaths: (input) => {
        if (raced++ === 0) {
          // The base moves between the landing's read of its tip and its compare-and-swap.
          writeFileSync(join(engine.repoPath, 'builder.txt'), 'theirs');
          repoGit('add', 'builder.txt');
          repoGit('commit', '-q', '-m', 'Builder work');
        }
        return real.landPaths(input);
      },
    };
    engine = await createTestEngine(
      {
        Alpha: [[write('src/api/a.txt'), commit('op-race-0001', ['src/api/a.txt']), turn]],
      },
      {},
      { git },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(raced).toBe(2);
    expect(ws(workstream.id).state).toBe('DONE');
    expect(repoGit('log', '-1', '--format=%s', 'HEAD^')).toBe('Builder work');
    expect(repoGit('ls-tree', '-r', '--name-only', 'HEAD')).toContain('src/api/a.txt');
  });
});

describe("a task's plan anchors at session start", () => {
  /** The excerpt of the fixture's f1 anchor (`src/runner.ts:3`), three lines lower in the base. */
  function commitMovedAnchor(): void {
    const env = isolatedGitEnv();
    mkdirSync(join(engine.repoPath, 'src'), { recursive: true });
    writeFileSync(
      join(engine.repoPath, 'src', 'runner.ts'),
      ['a', 'b', 'c', '// runner', '', 'const pack = build();', 'emit(pack);', ''].join('\n'),
    );
    execFileSync('git', ['-C', engine.repoPath, 'add', '-A'], { env });
    execFileSync('git', ['-C', engine.repoPath, 'commit', '-q', '-m', 'move the anchor'], { env });
  }

  /** Adds the task, pinned to p1#task-1 of the fixture Plan and citing f1. */
  function pinnedTask(title: string) {
    const bundle = parseBundle(bundleJson(engine.project.id));
    const bodies = inlineBodies(bundle);
    const added = engine.addTask(title);
    engine.state.write((ctx) => {
      const { shapeId } = importBundle(ctx, {
        projectId: engine.project.id,
        bundle,
        bodies,
        changes: planImportChanges(null, bundle, bodies),
      });
      const doc = findDocument(ctx.tx, shapeId, 'p1');
      const revision = doc && getAttachmentRevision(ctx.tx, doc.id, 1);
      if (!revision) throw new Error('no p1 revision');
      upsertTaskContext(ctx, {
        taskId: added.task.id,
        shapeId,
        revisionId: revision.id,
        section: 'task-1',
        shared: [],
        cites: ['f1'],
      });
    });
    return added;
  }

  it("a lane's first session checks its task's anchors before the pack, and its prompt shows the result", async () => {
    engine = await createTestEngine({ Alpha: [[turn]] });
    commitMovedAnchor();
    const { workstream } = pinnedTask('Alpha');
    engine.launch(workstream.id);
    await waitFor(() => engine.adapter.prompts.length > 0);
    const prompt = engine.adapter.prompts[0]?.prompt ?? '';
    expect(prompt).toContain('Anchor moved: src/runner.ts:3→6');
    expect(prompt).not.toContain('checked at');
    await engine.runner.cancel(workstream.id);
  });
});

describe('a repeat claim deadlock', () => {
  it('queues the yielder after its handoff, and launches it with the handoff once the other is done', async () => {
    const ask = (opId: string, name: string) => ({
      do: 'mcp' as const,
      tool: 'request_claim',
      args: { opId, kind: 'area', name, reason: `needs ${name}` },
    });
    engine = await createTestEngine(
      {
        Alpha: [
          [
            { do: 'await_signal', name: 'beta-waits' },
            ask('op-alpha-ui', 'ui'),
            {
              do: 'mcp',
              tool: 'write_handoff',
              args: handoffArgs('op-alpha-handoff', 'Finish the api change'),
            },
            turn,
          ],
          [write('src/api/a.txt'), commit('op-alpha-after', ['src/api/a.txt']), turn],
        ],
        Beta: [
          [
            ask('op-beta-api', 'api'),
            { do: 'await_signal', name: 'beta-done' },
            write('src/ui/b.txt'),
            commit('op-beta-ui', ['src/ui/b.txt']),
            turn,
          ],
        ],
      },
      {},
      {},
      { claims: { sliceMs: 60_000, pollMs: 10 } },
    );
    const alpha = engine.addTask('Alpha', ['api']).workstream;
    const beta = engine.addTask('Beta', ['ui']).workstream;
    // The two deadlocked once before, so the next deadlock between them also queues the yielder.
    engine.state.write((ctx) =>
      recordBreak(ctx, {
        yielder: alpha.id,
        other: beta.id,
        contested: [
          { kind: 'area', name: 'api' },
          { kind: 'area', name: 'ui' },
        ],
        queue: false,
      }),
    );
    engine.launch(alpha.id);
    engine.launch(beta.id);
    await waitFor(() => ws(beta.id).notice?.line.startsWith('Waiting for area api'));
    engine.adapter.signal('beta-waits');
    await waitFor(() => ws(alpha.id).notice?.line.includes('waits for a claim this one holds'));
    // Past the 2 minutes a deadlock stands before the later asker yields.
    engine.clock.advance(2 * 60_000);
    await waitFor(() => ws(alpha.id).state === 'QUEUED' && !engine.runner.isRunning(alpha.id));

    const waits = createQueueWaits({ state: engine.state, clock: engine.clock });
    const scheduler = createScheduler({
      folderHold: createFolderHold({ state: engine.state, bus: createEventBus() }),
      state: engine.state,
      clock: engine.clock,
      caps: { global: 4 },
      instanceId: 'test-daemon',
      leaseMs: 60_000,
      tickMs: 2_000,
      logger: silentLogger,
      runner: engine.runner,
      accounts: { ...engine.accounts, prepare: () => undefined },
      branches: createGit(),
      onWrongBranch: () => undefined,
      onWorktreeMissing: () => undefined,
      keptWork: { ready: () => true },
      waits,
    });
    expect(await scheduler.tick()).toBe(0);
    expect(waits.get(alpha.id)?.kind).toBe('turn');
    expect(listSessions(engine.store.db, alpha.id)).toHaveLength(1);

    engine.adapter.signal('beta-done');
    await waitFor(() => ws(beta.id).state === 'DONE');
    expect(ws(alpha.id).nextAction.kind).toBe('continue_from_handoff');
    expect(await scheduler.tick()).toBe(1);
    await engine.runner.idle();
    expect(listSessions(engine.store.db, alpha.id)).toHaveLength(2);
    // The queue is the same run waiting: no new run is made for it.
    expect(listWorkstreams(engine.store.db, {})).toHaveLength(2);
  });
});

describe('a gate that fails on another task’s uncommitted files in a shared folder', () => {
  // The check reads the whole folder: it names x.py while Beta holds it as DIRTY (uncommitted), and
  // bad.txt once Alpha has committed it.
  const folderCheck = [
    'bad=0',
    `if grep -q DIRTY src/ui/x.py 2>/dev/null; then echo 'ui/x.py:1:89: E501 line too long'; bad=1; fi`,
    `if test -f src/api/bad.txt; then echo 'src/api/bad.txt:1:1: E501 line too long'; bad=1; fi`,
    'exit $bad',
  ].join('; ');
  const gateEvidence = (id: Parameters<typeof ws>[0]) =>
    listEvidence(engine.store.db, id).filter((e) => e.kind === 'gate');

  const settlesInSession = [
    [
      write('src/ui/x.py', 'DIRTY'),
      { do: 'await_signal' as const, name: 'beta-settles' },
      write('src/ui/x.py', 'clean'),
      commit('op-held-beta', ['src/ui/x.py']),
      turn,
    ],
  ];

  async function startBothLanes(
    alphaFile: string,
    betaSessions: FakeScriptBook[string] = settlesInSession,
    git?: Git,
    onLaneFreed?: () => void,
    claims?: { sliceMs: number; pollMs: number },
  ) {
    // The engine's state store is made with the engine, and the runner reads the waits through this.
    const held: { waits?: ReturnType<typeof createQueueWaits> } = {};
    engine = await createTestEngine(
      {
        Alpha: [[write(alphaFile), commit('op-held-alpha', [alphaFile]), turn]],
        Beta: betaSessions,
      },
      { delivery: 'local', gateCommand: 'true', changedCheckCommand: folderCheck },
      {
        ...(git ? { git } : {}),
        ...(onLaneFreed ? { onLaneFreed } : {}),
        gateWaits: {
          gateSlot: (id, ahead) => held.waits?.gateSlot(id, ahead),
          gateTurn: (id) => held.waits?.gateTurn(id),
          gateFiles: (id, input) => held.waits?.gateFiles(id, input),
          gateFix: (id, input) => held.waits?.gateFix(id, input),
          gateCrash: (id, input) => held.waits?.gateCrash(id, input),
          gateUncommitted: (id, paths) => held.waits?.gateUncommitted(id, paths),
          endGate: (id) => held.waits?.endGate(id),
        },
      },
      claims ? { claims } : {},
    );
    const queueWaits = createQueueWaits({ state: engine.state, clock: engine.clock });
    held.waits = queueWaits;
    const beta = engine.addTask('Beta', ['ui']).workstream;
    const alpha = engine.addTask('Alpha', ['api']).workstream;
    engine.launch(beta.id);
    await waitFor(() => existsSync(join(engine.repoPath, 'src/ui/x.py')) || undefined);
    engine.launch(alpha.id);
    return { alpha, beta, waits: queueWaits };
  }

  it('holds the run with no attempt used, names the other task, and runs the gate again once its files are committed', async () => {
    const { alpha, beta, waits } = await startBothLanes('src/api/a.txt');
    await waitFor(() => waits.get(alpha.id)?.kind === 'gate' || undefined);

    expect(waits.get(alpha.id)?.line).toContain('"Beta" to commit or revert src/ui/x.py');
    expect(ws(alpha.id)).toMatchObject({ state: 'VERIFYING', attempt: 0 });
    expect(gateEvidence(alpha.id)).toEqual([]);

    engine.adapter.signal('beta-settles');
    await waitFor(() => ws(beta.id).state === 'DONE' || undefined);
    await waitFor(() => {
      engine.clock.advance(GATE_FILES_POLL_MS);
      return ws(alpha.id).state === 'DONE' || undefined;
    });
    expect(gateEvidence(alpha.id).map((e) => e.exitCode)).toEqual([0]);
    expect(ws(alpha.id).attempt).toBe(0);
  });

  // Value: protects=a held run waits for an owner that ended its turn with the files uncommitted;
  // fails_when=the hold ends once the owner leaves a writing state, so the gate reruns on the same
  // files; why_new=escaped bug (held shared-folder gate); no_claim=a ship gate's hold.
  it('keeps holding when its owner ends its turn with the files uncommitted, until the owner commits them', async () => {
    const real = createGit();
    let reads = 0;
    const git: Git = {
      ...real,
      changedPaths: (...args) => {
        reads += 1;
        return real.changedPaths(...args);
      },
    };
    const { alpha, beta, waits } = await startBothLanes(
      'src/api/a.txt',
      [
        [write('src/ui/x.py', 'DIRTY'), { do: 'await_signal', name: 'beta-settles' }, turn],
        [write('src/ui/x.py', 'clean'), commit('op-held-beta', ['src/ui/x.py']), turn],
      ],
      git,
    );
    await waitFor(() => waits.get(alpha.id)?.kind === 'gate' || undefined);

    engine.adapter.signal('beta-settles');
    await waitFor(
      () => (ws(beta.id).state === 'QUEUED' && !engine.runner.isRunning(beta.id)) || undefined,
    );
    expect(ws(beta.id).nextAction.kind).toBe('uncommitted');
    // Only the hold reads the folder now: three reads are its polls with the owner queued.
    const before = reads;
    await waitFor(() => {
      engine.clock.advance(GATE_FILES_POLL_MS);
      return reads >= before + 3 || undefined;
    });
    expect(waits.get(alpha.id)?.line).toContain('"Beta" to commit or revert src/ui/x.py');
    expect(listWorkstreams(engine.store.db, {})).toHaveLength(2);
    expect([...engine.runner.gateAwaited()]).toEqual([beta.id]);

    engine.launch(beta.id);
    await waitFor(() => ws(beta.id).state === 'DONE' || undefined);
    await waitFor(() => {
      engine.clock.advance(GATE_FILES_POLL_MS);
      return ws(alpha.id).state === 'DONE' || undefined;
    });
    expect(gateEvidence(alpha.id).map((e) => e.exitCode)).toEqual([0]);
    expect(ws(alpha.id).attempt).toBe(0);
  });

  // Value: protects=a held gate and the run it waits on never wait for each other when that run asks
  // for an area the held run keeps; fails_when=request_claim keeps the asker waiting in its session,
  // or its park leaves its claims on the held files; why_new=claims and recovery (gate hold
  // deadlock); no_claim=a Workbench page, or a gate read while the park is still moving the files.
  it('lets the held run go when its owner leaves to wait for a claim the held run keeps', async () => {
    const { alpha, beta, waits } = await startBothLanes(
      'src/api/a.txt',
      [
        [
          write('src/ui/x.py', 'DIRTY'),
          { do: 'await_signal', name: 'beta-asks' },
          {
            do: 'mcp',
            tool: 'request_claim',
            args: { opId: 'op-held-ask', kind: 'area', name: 'api', reason: 'the fix is in api' },
          },
          { do: 'mcp', tool: 'write_handoff', args: handoffArgs('op-held-handoff', 'Fix api') },
          turn,
        ],
      ],
      undefined,
      undefined,
      { sliceMs: 200, pollMs: 10 },
    );
    await waitFor(() => waits.get(alpha.id)?.kind === 'gate' || undefined);

    engine.adapter.signal('beta-asks');
    // Beta's claims go only once the park has put its files on its lane.
    await waitFor(() => activeClaims(engine.store.db, beta.id).length === 0 || undefined);
    await waitFor(() => {
      engine.clock.advance(GATE_FILES_POLL_MS);
      return ws(alpha.id).state === 'DONE' || undefined;
    });
    expect(ws(alpha.id).attempt).toBe(0);
    expect(ws(beta.id)).toMatchObject({ state: 'QUEUED', attempt: 0 });
  });

  // Value: protects=of two verifying runs whose gates blame each other, only one holds on the other;
  // fails_when=a gate-held run counts as an owner, so both wait for ever; why_new=recovery (gate hold
  // deadlock); no_claim=two gates that read their facts at the same instant.
  it('never makes a run wait on an owner whose own gate is held', async () => {
    // The first gate run (Alpha's) blames Beta's file, and every later one Alpha's.
    const blameEachOther = [
      `if mkdir .git/blamed 2>/dev/null; then echo 'src/ui/x.py:1:1: E501'; exit 1; fi`,
      `echo 'src/api/a.txt:1:1: E501'`,
      'exit 1',
    ].join('; ');
    const held: { waits?: ReturnType<typeof createQueueWaits> } = {};
    engine = await createTestEngine(
      {
        Alpha: [[write('src/api/a.txt'), commit('op-mutual-alpha', ['src/api/a.txt']), turn]],
        Beta: [
          [
            write('src/ui/x.py', 'DIRTY'),
            { do: 'await_signal', name: 'beta-ends' },
            commit('op-mutual-beta', ['src/ui/x.py']),
            turn,
          ],
        ],
      },
      { delivery: 'local', gateCommand: 'true', changedCheckCommand: blameEachOther },
      {
        gateWaits: {
          gateSlot: (id, ahead) => held.waits?.gateSlot(id, ahead),
          gateTurn: (id) => held.waits?.gateTurn(id),
          gateFiles: (id, input) => held.waits?.gateFiles(id, input),
          gateFix: (id, input) => held.waits?.gateFix(id, input),
          gateCrash: (id, input) => held.waits?.gateCrash(id, input),
          gateUncommitted: (id, paths) => held.waits?.gateUncommitted(id, paths),
          endGate: (id) => held.waits?.endGate(id),
        },
      },
    );
    const waits = createQueueWaits({ state: engine.state, clock: engine.clock });
    held.waits = waits;
    const beta = engine.addTask('Beta', ['ui']).workstream;
    const alpha = engine.addTask('Alpha', ['api']).workstream;
    engine.launch(beta.id);
    await waitFor(() => existsSync(join(engine.repoPath, 'src/ui/x.py')) || undefined);
    engine.launch(alpha.id);
    await waitFor(() => waits.get(alpha.id)?.kind === 'gate' || undefined);

    engine.adapter.signal('beta-ends');
    // Beta's gate names Alpha's file, and Alpha's gate is held: a fix task for it would need the area
    // Alpha keeps, so Beta is sent back instead of waiting for one.
    await waitFor(() => ws(beta.id).state === 'QUEUED' || undefined);
    expect(ws(beta.id)).toMatchObject({ attempt: 1, nextAction: { kind: 'fix' } });
    // No fix task was filed.
    expect(listWorkstreams(engine.store.db, {})).toHaveLength(2);
    await engine.runner.cancel(alpha.id);
  });

  // Value: protects=a gate already waiting for a fix task stops waiting once a gate-held run keeps an
  // area the task needs; fails_when=only the run's own claims are read, so two held runs wait on fix
  // tasks that can never start; why_new=recovery (gate hold deadlock); no_claim=a ship gate's wait.
  it('stops waiting for a fix task once a held run keeps the area it needs', async () => {
    // The first gate (Beta's) names a file nobody claims in api, the second (Alpha's) one in docs, and
    // every later one the api file again.
    const check = [
      `if mkdir .git/first 2>/dev/null; then echo 'src/api/z.txt:1:1: E501'; exit 1; fi`,
      `if mkdir .git/second 2>/dev/null; then echo 'docs/w.txt:1:1: E501'; exit 1; fi`,
      `echo 'src/api/z.txt:1:1: E501'`,
      'exit 1',
    ].join('; ');
    const held: { waits?: ReturnType<typeof createQueueWaits> } = {};
    engine = await createTestEngine(
      {
        Alpha: [[write('src/api/a.txt'), commit('op-late-alpha', ['src/api/a.txt']), turn]],
        Beta: [[write('src/ui/x.py'), commit('op-late-beta', ['src/ui/x.py']), turn]],
      },
      {
        delivery: 'local',
        gateCommand: 'true',
        changedCheckCommand: check,
        areas: ['api', 'ui', 'docs'].map((name) => ({
          name,
          globs: [name === 'docs' ? 'docs/**' : `src/${name}/**`],
        })),
      },
      {
        gateWaits: {
          gateSlot: (id, ahead) => held.waits?.gateSlot(id, ahead),
          gateTurn: (id) => held.waits?.gateTurn(id),
          gateFiles: (id, input) => held.waits?.gateFiles(id, input),
          gateFix: (id, input) => held.waits?.gateFix(id, input),
          gateCrash: (id, input) => held.waits?.gateCrash(id, input),
          gateUncommitted: (id, paths) => held.waits?.gateUncommitted(id, paths),
          endGate: (id) => held.waits?.endGate(id),
        },
      },
    );
    const waits = createQueueWaits({ state: engine.state, clock: engine.clock });
    held.waits = waits;
    for (const path of ['src/api/z.txt', 'docs/w.txt']) {
      mkdirSync(dirname(join(engine.repoPath, path)), { recursive: true });
      writeFileSync(join(engine.repoPath, path), 'left by hand\n');
    }
    const beta = engine.addTask('Beta', ['ui']).workstream;
    const alpha = engine.addTask('Alpha', ['api']).workstream;
    engine.launch(beta.id);
    await waitFor(() => waits.get(beta.id)?.line.includes('fix task'));
    // Alpha claims api, which Beta's fix task needs, and its own gate is then held.
    engine.launch(alpha.id);
    await waitFor(() => waits.get(alpha.id)?.line.includes('fix task'));
    await waitFor(() => {
      engine.clock.advance(GATE_FILES_POLL_MS);
      return ws(beta.id).state === 'QUEUED' || undefined;
    });
    expect(ws(beta.id)).toMatchObject({ attempt: 1, nextAction: { kind: 'fix' } });
    await engine.runner.cancel(alpha.id);
  });

  // Value: protects=a gate never waits for a fix task whose session needs a hazard the run keeps;
  // fails_when=only the fix task's areas are compared with the run's claims; why_new=claims (gate hold
  // deadlock); no_claim=a hazard no glob ties to the files that the session never asks for.
  it.each([
    { needs: 'its files sit under', globs: ['src/db/**'], asks: false },
    { needs: 'its session parked on', globs: ['migrations/**'], asks: true },
  ])('never waits for a fix task that needs a hazard $needs', async ({ globs, asks }) => {
    const held: { waits?: ReturnType<typeof createQueueWaits> } = {};
    engine = await createTestEngine(
      { Alpha: [[write('src/api/a.txt'), commit('op-hazard-alpha', ['src/api/a.txt']), turn]] },
      {
        delivery: 'local',
        gateCommand: 'true',
        changedCheckCommand: `echo 'src/db/z.txt:1:1: E501'; exit 1`,
        areas: ['api', 'db'].map((name) => ({ name, globs: [`src/${name}/**`] })),
        hazards: [{ name: 'schema', globs, commands: [] }],
      },
      {
        gateWaits: {
          gateSlot: (id, ahead) => held.waits?.gateSlot(id, ahead),
          gateTurn: (id) => held.waits?.gateTurn(id),
          gateFiles: (id, input) => held.waits?.gateFiles(id, input),
          gateFix: (id, input) => held.waits?.gateFix(id, input),
          gateCrash: (id, input) => held.waits?.gateCrash(id, input),
          gateUncommitted: (id, paths) => held.waits?.gateUncommitted(id, paths),
          endGate: (id) => held.waits?.endGate(id),
        },
      },
    );
    const waits = createQueueWaits({ state: engine.state, clock: engine.clock });
    held.waits = waits;
    mkdirSync(join(engine.repoPath, 'src/db'), { recursive: true });
    writeFileSync(join(engine.repoPath, 'src/db/z.txt'), 'left by hand\n');
    const alpha = engine.addTask('Alpha', ['api', 'schema']).workstream;
    engine.launch(alpha.id);
    if (asks) {
      await waitFor(() => waits.get(alpha.id)?.line.includes('fix task'));
      // The fix task's session asked for the hazard Alpha keeps, and left to wait for it.
      const fix = listWorkstreams(engine.store.db, {}).find((w) => w.id !== alpha.id);
      assert(fix);
      engine.state.write((ctx) => {
        parkOnClaim(ctx, { workstreamId: fix.id, kind: 'hazard', name: 'schema' });
      });
    }
    await waitFor(() => {
      engine.clock.advance(GATE_FILES_POLL_MS);
      return ws(alpha.id).state === 'QUEUED' || undefined;
    });
    expect(ws(alpha.id)).toMatchObject({ attempt: 1, nextAction: { kind: 'fix' } });
    // A fix task is filed only where the need showed after the wait began.
    expect(listWorkstreams(engine.store.db, {})).toHaveLength(asks ? 2 : 1);
  });

  // Value: protects=the fix task a held gate waits on starts beside that run in Your Folder, through the
  // real scheduler, in either delivery; fails_when=it asks for the folder claim the held run keeps, gives
  // way to a chat that waits for that run, or has no batch where only batched work launches;
  // why_new=escaped bug (gate hold deadlock); no_claim=a chat's turn or a takeover.
  it.each([Delivery.Local, Delivery.PullRequest])(
    'starts the fix task a held run waits for although that run keeps Your Folder (%s delivery)',
    async (delivery) => {
      const check = `if grep -q DIRTY src/ui/z.txt; then echo 'src/ui/z.txt:1:1: E501'; exit 1; fi`;
      const held: { waits?: ReturnType<typeof createQueueWaits> } = {};
      engine = await createTestEngine(
        {
          Alpha: [[write('src/api/a.txt'), commit('op-turn-alpha', ['src/api/a.txt']), turn]],
          'Fix the failing check in src/ui/z.txt': [
            [write('src/ui/z.txt', 'clean'), commit('op-turn-fix', ['src/ui/z.txt']), turn],
            // The filed task's plan reviews it, so it lands only once that step runs too.
            [
              {
                do: 'mcp' as const,
                tool: 'complete_step',
                args: { opId: 'op-turn-fix-review', summary: 'Clean.', verdict: 'approve' },
              },
              turn,
            ],
          ],
        },
        { delivery, gateCommand: 'true', changedCheckCommand: check, prTitlePrefix: 'feat(app)' },
        {
          gateWaits: {
            gateSlot: (id, ahead) => held.waits?.gateSlot(id, ahead),
            gateTurn: (id) => held.waits?.gateTurn(id),
            gateFiles: (id, input) => held.waits?.gateFiles(id, input),
            gateFix: (id, input) => held.waits?.gateFix(id, input),
            gateCrash: (id, input) => held.waits?.gateCrash(id, input),
            gateUncommitted: (id, paths) => held.waits?.gateUncommitted(id, paths),
            endGate: (id) => held.waits?.endGate(id),
          },
        },
      );
      const waits = createQueueWaits({ state: engine.state, clock: engine.clock });
      held.waits = waits;
      // Pull-request work in Your Folder runs in a batch whose branch is checked out there.
      let batchId: BatchId | undefined;
      if (delivery === Delivery.PullRequest) {
        const git = (...args: string[]) =>
          execFileSync('git', ['-C', engine.repoPath, ...args], {
            env: isolatedGitEnv(),
            encoding: 'utf8',
          }).trim();
        git('checkout', '-q', '-b', 'batch/one');
        batchId = engine.state.write((ctx) => {
          const inserted = insertBatch(ctx, {
            projectId: engine.project.id,
            title: 'One task',
            baseBranch: 'main',
          });
          return transitionBatch(ctx, inserted.id, {
            to: 'OPEN',
            patch: { branch: 'batch/one', baseSha: git('rev-parse', 'HEAD') },
          }).id;
        });
      }
      mkdirSync(join(engine.repoPath, 'src/ui'), { recursive: true });
      writeFileSync(join(engine.repoPath, 'src/ui/z.txt'), 'DIRTY\n');
      const folderHold = createFolderHold({ state: engine.state, bus: createEventBus() });
      const scheduler = createScheduler({
        folderHold,
        state: engine.state,
        clock: engine.clock,
        caps: { global: 1 },
        instanceId: 'test-daemon',
        leaseMs: 60_000,
        tickMs: 2_000,
        logger: silentLogger,
        runner: engine.runner,
        accounts: { ...engine.accounts, prepare: () => undefined },
        branches: createGit(),
        onWrongBranch: () => undefined,
        onWorktreeMissing: () => undefined,
        keptWork: engine.keptWork,
        awaitedHolders: () => engine.runner.gateAwaited(),
        joinsHeldFolder: (id) => engine.runner.joinsHeldFolder(id),
      });
      const alpha = engine.addTask('Alpha', ['api'], [], undefined, batchId).workstream;
      expect(await scheduler.tick()).toBe(1);
      await waitFor(() => waits.get(alpha.id)?.line.includes('fix task'));
      // A chat parks its message until the folder frees, which it does only once Alpha is done.
      const chat = engine.state.write((ctx) => {
        const id = mintId('Chat');
        const conversation = insertConversation(ctx, {
          projectId: engine.project.id,
          owner: { kind: ConversationOwnerKind.Chat, id },
          profile: ConversationProfile.Explore,
          state: ConversationState.IdleCold,
        });
        return insertChat(ctx, {
          id,
          projectId: engine.project.id,
          conversationId: conversation.id,
          title: 'Retry login',
          tabPosition: 0,
        });
      });
      folderHold.wait(engine.project.id, chat.id, () => 'kept');

      const [fix] = engine.runner.gateAwaited();
      assert(fix);
      expect(await scheduler.tick()).toBe(1);
      // Let each step release the lane before ticking again. The held run keeps the folder throughout, so
      // `idle` cannot say when the fix run is done, and a whole session with git work in it outlasts the
      // default deadline on a loaded machine.
      await waitFor(() => !engine.runner.isRunning(fix), 60_000);
      expect(ws(fix).state).toBe('QUEUED');
      expect(await scheduler.tick()).toBe(1);
      await waitFor(() => !engine.runner.isRunning(fix), 60_000);
      expect(ws(fix).state).toBe('DONE');

      // Only the held gate's poll needs the clock. Its initial file read can still be finishing.
      await waitFor(() => {
        engine.clock.advance(GATE_FILES_POLL_MS);
        return engine.runner.gateHoldOf(alpha.id) === null;
      });
      await engine.runner.idle();
      expect(ws(alpha.id).state).toBe('DONE');
      expect(ws(alpha.id).attempt).toBe(0);
    },
  );

  it('still sends the run back when the failure names a file it committed itself', async () => {
    const { alpha } = await startBothLanes('src/api/bad.txt');
    await waitFor(
      () =>
        (ws(alpha.id).nextAction.kind === 'fix' && ws(alpha.id).state === 'QUEUED') || undefined,
    );
    expect(ws(alpha.id).attempt).toBe(1);
  });

  // Value: protects=a fix task a lane gate files starts without waiting for the periodic tick;
  // fails_when=the hold files it and asks the scheduler for nothing; why_new=escaped bug (unowned
  // fix left queued); no_claim=that the scheduler then launches it.
  it('ends the hold when its owner is cancelled, reads the gate afresh and asks for the fix task to be scheduled', async () => {
    // The number of runs there were at each request for a scheduler tick.
    const ticks: number[] = [];
    const { alpha, beta, waits } = await startBothLanes(
      'src/api/a.txt',
      settlesInSession,
      undefined,
      () => ticks.push(listWorkstreams(engine.store.db, {}).length),
    );
    await waitFor(() => waits.get(alpha.id)?.kind === 'gate' || undefined);
    expect(ws(alpha.id)).toMatchObject({ state: 'VERIFYING', attempt: 0 });

    await engine.runner.cancel(beta.id);
    // No run can settle the file now, so the hold ends and the gate reads it again. Nobody owns the
    // file and no gate passed with it, and the run did not write it: it waits for the project's one fix
    // task for it, charged nothing.
    await waitFor(() => {
      engine.clock.advance(GATE_FILES_POLL_MS);
      return (waits.get(alpha.id)?.line ?? '').includes('fix task') || undefined;
    });
    expect(ws(alpha.id)).toMatchObject({ state: 'VERIFYING', attempt: 0 });
    expect(gateEvidence(alpha.id)).toEqual([]);
    // Alpha, Beta and the fix task's run: a request made once all three were there.
    expect(ticks).toContain(3);
    // Alpha fills a lane until the fix task has run, so the scheduler may start it over the caps.
    const fixRuns = listWorkstreams(engine.store.db, {}).filter(
      (w) => w.id !== alpha.id && w.id !== beta.id,
    );
    expect([...engine.runner.gateAwaited()]).toEqual(fixRuns.map((w) => w.id));
  });
});

describe('a gate whose database connection drops', () => {
  // The first run loses its connection with the run's own file in its output, as a dropped database
  // fails whatever was running; the second passes. The flag lives in .git, outside what git lists.
  const dropsOnce = [
    'if test -f .git/dropped-once; then exit 0; fi',
    'touch .git/dropped-once',
    "echo 'src/api/a.txt:1:1: psycopg.OperationalError: server closed the connection unexpectedly'",
    'exit 1',
  ].join('; ');

  it('runs the gate again once with no attempt used, and keeps the crash on record', async () => {
    engine = await createTestEngine(
      { Alpha: [[write('src/api/a.txt', 'a'), commit('op-drop-alpha', ['src/api/a.txt']), turn]] },
      { delivery: 'local', gateCommand: 'true', changedCheckCommand: dropsOnce },
    );
    const alpha = engine.addTask('Alpha', ['api']).workstream;
    engine.launch(alpha.id);

    await waitFor(() => ws(alpha.id).state === 'DONE' || undefined);
    expect(ws(alpha.id).attempt).toBe(0);
    expect(
      listEvidence(engine.store.db, alpha.id)
        .filter((e) => e.kind === 'gate')
        .map((e) => e.exitCode),
    ).toEqual([1, 0]);
  });

  // Value: protects=a drop printed only in a failing step's log costs no attempt and is on record for
  // the two-run rule; fails_when=only the gate's own output is read for a crash; why_new=escaped bug
  // (a run charged for a dropped Postgres connection); no_claim=a log from any runner but this shape.
  it('reads the drop from the failing step’s log when the gate’s output only names the log', async () => {
    const loggedDrop = [
      'if test -f .git/dropped-once; then exit 0; fi',
      'touch .git/dropped-once',
      'echo .gate/ >> .git/info/exclude',
      'mkdir -p .gate',
      "printf '%s\\n' '=== FAILURES ===' '___ test_orders ___' " +
        "'E   psycopg.OperationalError: server closed the connection unexpectedly' " +
        "'=== short test summary info ===' 'FAILED src/api/test_a.py::test_orders - psycopg.Op...' " +
        '> .gate/test.log',
      "echo 'FAILED test: pytest (log .gate/test.log)'",
      'exit 1',
    ].join('; ');
    engine = await createTestEngine(
      {
        Alpha: [
          [write('src/api/test_a.py', 'a'), commit('op-logged-drop', ['src/api/test_a.py']), turn],
        ],
      },
      { delivery: 'local', gateCommand: 'true', changedCheckCommand: loggedDrop },
    );
    const alpha = engine.addTask('Alpha', ['api']).workstream;
    engine.launch(alpha.id);

    await waitFor(() => ws(alpha.id).state === 'DONE' || ws(alpha.id).attempt > 0 || undefined);
    expect(ws(alpha.id).attempt).toBe(0);
    const [crash] = listEvidence(engine.store.db, alpha.id).filter((e) => e.kind === 'gate');
    expect(crash?.summary).toContain('server closed the connection unexpectedly');
  });
});

describe('a gate that fails on a file another task committed after this run started', () => {
  // Alpha's own file breaks a check that names Beta's committed one.
  const breaks = [
    `if test -f src/api/breaks.txt; then echo 'src/ui/x.py:1:1: F401 unused import'; exit 1; fi`,
    'exit 0',
  ].join('; ');

  it('charges the run at once when the file’s last writer passed its gate with it and nobody wrote since', async () => {
    engine = await createTestEngine(
      {
        Alpha: [
          [
            { do: 'await_signal', name: 'alpha-go' },
            write('src/api/breaks.txt', 'x'),
            commit('op-breaks-alpha', ['src/api/breaks.txt']),
            turn,
          ],
        ],
        Beta: [[write('src/ui/x.py', 'clean'), commit('op-breaks-beta', ['src/ui/x.py']), turn]],
      },
      { delivery: 'local', gateCommand: 'true', changedCheckCommand: breaks },
    );
    const alpha = engine.addTask('Alpha', ['api']).workstream;
    const beta = engine.addTask('Beta', ['ui']).workstream;
    engine.launch(alpha.id);
    await waitFor(() => ws(alpha.id).state === 'RUNNING' || undefined);
    engine.launch(beta.id);
    await waitFor(() => ws(beta.id).state === 'DONE' || undefined);
    expect(
      listEvidence(engine.store.db, beta.id).some((e) => e.kind === 'gate' && e.exitCode === 0),
    ).toBe(true);

    engine.adapter.signal('alpha-go');
    await waitFor(
      () =>
        (ws(alpha.id).nextAction.kind === 'fix' && ws(alpha.id).state === 'QUEUED') || undefined,
    );
    expect(ws(alpha.id).attempt).toBe(1);
  });
});
