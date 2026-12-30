import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  InboxKind,
  LEFT_OUT_NOTICE_KEY,
  REVERT_COMMIT_LINE,
  Urgency,
  WatchpointLoudness,
  ReviewCardDetail,
  reviewRounds,
  type Rigor,
  type WorkstreamId,
  blockingFindings,
} from '@10db/contracts';
import {
  getTask,
  listEventsAfter,
  listEvidence,
  listTasks,
  listInbox,
  listSessions,
  patchTask,
  setPlaybook,
  setWorkstreamNotice,
} from '@10db/db';
import { assert, describe, expect, it, onTestFinished } from 'vitest';
import { createBatchCardAnswers } from '../delivery';
import { RESULT_NUDGE } from '../briefing';
import { createUpdatesService } from '../updates';
import { newestWatchpointRow, raiseLookCard } from '../watchpoints';
import type { GateResult } from '../verify';
import type { FakeScriptBook } from '../sessions';
import { handoffArgs, waitFor } from '../../test/fixtures';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { noticesPosted } from '../../test/notices-posted';
import {
  write,
  commit,
  turn,
  runnerScenario,
  approve,
  implement,
  worktreeBatch,
} from '../../test/runner-scenario';

let engine: TestEngine;
const { ws, until } = runnerScenario(() => engine);

describe('flows', () => {
  const reject = (opId: string, notes = '1. The empty state has no test.') => ({
    do: 'mcp' as const,
    tool: 'complete_step',
    args: {
      opId,
      summary: notes,
      verdict: 'reject',
      findings: [{ blocking: true, text: notes.slice(0, 600), fromFix: true }],
    },
  });
  const plan = (opId: string, summary = 'PLAN') => ({
    do: 'mcp' as const,
    tool: 'complete_step',
    args: { opId, summary, verdict: null },
  });
  const step = (id: Parameters<typeof ws>[0], i: number) => ws(id).steps[i];

  it('runs implement then review to DONE when the reviewer approves, ending the review as done though a command it started still runs in the background', async () => {
    engine = await createTestEngine({
      Alpha: [
        implement('op-flow-0001'),
        [approve('op-flow-0002'), { do: 'background', tasks: ['pnpm dev'] }, turn, { do: 'hang' }],
      ],
    });
    const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      stepIndex: 1,
      // Standard's review runs the Balanced tier at high effort.
      model: 'claude-sonnet-5-5',
      effort: 'high',
    });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(ws(workstream.id).steps.map((s) => s.status)).toEqual(['done', 'done']);
    expect(engine.adapter.prompts[1]?.prompt).toContain('Your step: 2 of 2, review, as Reviewer.');
    // A task whose branch is its own is reviewed on its diff, with no commit list.
    expect(engine.adapter.prompts[1]?.prompt).not.toContain('other tasks also commit to');
    expect(
      listEvidence(engine.store.db, workstream.id).filter((e) => e.kind === 'gate'),
    ).toHaveLength(1);
    expect(listSessions(engine.store.db, workstream.id).map((s) => s.exitReason)).toEqual([
      'step_done',
      'step_done',
    ]);
  });

  describe('a send-back is fixed by the session that wrote the code, or a fresh one', () => {
    const script = [
      implement('op-fixby-0011'),
      [reject('op-fixby-0012'), turn],
      implement('op-fixby-0013'),
      [approve('op-fixby-0014'), turn],
    ];

    it('resumes the build session on its own model, with no escalation, when the row says resumed', async () => {
      engine = await createTestEngine({ Alpha: script });
      const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
      await until(workstream.id, (s) => s === 'DONE' || s === 'FAILED');
      expect(ws(workstream.id).state).toBe('DONE');
      const sessions = listSessions(engine.store.db, workstream.id);
      const build = sessions[0];
      expect(sessions).toHaveLength(4);
      expect(engine.adapter.prompts[2]?.resume).toBe(build?.providerSessionId);
      expect(sessions[2]?.model).toBe(build?.model);
      expect(sessions[2]?.effort).toBe(build?.effort);
      expect(step(workstream.id, 0)).toMatchObject({
        model: build?.model,
        attempts: 1,
        providerSessionId: build?.providerSessionId,
      });
      expect(engine.adapter.prompts[2]?.prompt).toContain('Its findings are below.');
      expect(engine.adapter.prompts[2]?.prompt).toContain('1. The empty state has no test.');
      expect(step(workstream.id, 0)?.reason).toContain('fixing in its own session');
      expect(step(workstream.id, 0)?.reason).not.toContain('escalated');
    });

    it('starts a fresh session one profile up, once, when the resumed fix crashes', async () => {
      engine = await createTestEngine({
        Alpha: [
          implement('op-fixby-0021'),
          [reject('op-fixby-0022'), turn],
          [{ do: 'crash', message: 'boom' }],
          implement('op-fixby-0023'),
          [approve('op-fixby-0024'), turn],
        ],
      });
      const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
      await until(workstream.id, (s) => s === 'DONE' || s === 'FAILED');
      expect(ws(workstream.id).state).toBe('DONE');
      const sessions = listSessions(engine.store.db, workstream.id);
      expect(engine.adapter.prompts[2]?.resume).toBe(sessions[0]?.providerSessionId);
      expect(engine.adapter.prompts[3]?.resume).toBeNull();
      // The build ran Sonnet at high; the next rung of the default ladder is Opus at medium.
      expect(sessions[3]?.model).toBe('claude-opus-5-5');
      expect(sessions[3]?.effort).toBe('medium');
      expect(step(workstream.id, 0)).toMatchObject({
        fixFresh: 'done',
        model: 'claude-opus-5-5',
        effort: 'medium',
      });
    });

    it('steps the model up once, for the gate, when a gate fails after a resumed fix finished', async () => {
      const gate = 'test ! -f src/api/bad.txt || test -f src/api/ok.txt';
      engine = await createTestEngine(
        {
          Alpha: [
            implement('op-fixby-0031'),
            [reject('op-fixby-0032'), turn],
            [write('src/api/bad.txt'), commit('op-fixby-0033', ['src/api/bad.txt']), turn],
            [write('src/api/ok.txt'), commit('op-fixby-0034', ['src/api/ok.txt']), turn],
            [approve('op-fixby-0035'), turn],
          ],
        },
        { delivery: 'local', gateCommand: gate, changedCheckCommand: gate },
      );
      const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
      await until(workstream.id, (s) => s === 'DONE' || s === 'FAILED');
      expect(ws(workstream.id).state).toBe('DONE');
      const sessions = listSessions(engine.store.db, workstream.id);
      // The gate's own step-up is the only one: the fix after it is not a resume that fell back to fresh.
      expect(sessions[3]?.model).toBe('claude-opus-5-5');
      expect(sessions[3]?.effort).toBe('medium');
      expect(step(workstream.id, 0)?.reason).not.toContain('acceptance check');
      expect(step(workstream.id, 0)?.reason.match(/escalated/g) ?? []).toHaveLength(1);
    });
  });

  it('hands the reviewer the current attempt of a verification-only build report, after a send-back too', async () => {
    // A task that only checks things commits nothing: the build's last message is the whole result.
    // The card showed it, but the review's brief listed only steps with a recorded result, so each
    // reviewer had nothing of the build to judge, and a send-back left the next one no better off.
    const first =
      'Docker status: exit 0. HTTP check on localhost:8080: skipped, precondition PORT-FORWARD-MISSING.';
    const second = 'Docker status: exit 0. HTTP check on localhost:8080: exit 7, CURL-SEVEN.';
    engine = await createTestEngine({
      Alpha: [
        [{ do: 'turn_complete', text: first }],
        [reject('op-report-0001', '1. Run the HTTP check.'), turn],
        [{ do: 'turn_complete', text: second }],
        [approve('op-report-0002'), { do: 'turn_complete', text: 'Reviewed.' }],
      ],
    });
    const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
    await until(workstream.id, (s) => s === 'DONE' || s === 'FAILED');
    expect(ws(workstream.id).state).toBe('DONE');
    const [, review1, , review2] = engine.adapter.prompts.map((p) => p.prompt);
    expect(review1).toContain(`Implementation report, attempt 1`);
    expect(review1).toContain(first);
    // The second reviewer judges the build after the send-back, and is told which attempt that is.
    expect(review2).toContain(`Implementation report, attempt 2`);
    expect(review2).toContain(second);
    expect(review2).not.toContain(first);
    const builds = listSessions(engine.store.db, workstream.id);
    expect(step(workstream.id, 0)?.report).toMatchObject({
      summary: second,
      sessionId: builds[2]?.id,
      attempt: 2,
    });
    // The report it replaced is kept, for what it says was skipped or deferred.
    expect(step(workstream.id, 0)?.earlierReports).toMatchObject([{ summary: first, attempt: 1 }]);
    // The review's result is its own, and its step carries no report.
    expect(step(workstream.id, 1)?.result?.summary).toBe('Looks right.');
    expect(step(workstream.id, 1)?.report).toBeUndefined();
  });

  it('sends a rejection back to the implement step, one profile up, with the notes', async () => {
    engine = await createTestEngine({
      Alpha: [
        implement('op-flow-0011'),
        [reject('op-flow-0012'), turn],
        implement('op-flow-0013'),
        [approve('op-flow-0014'), turn],
      ],
    });
    // The row says fresh, which is what Careful and Critical do: Standard resumes by default.
    engine.state.write((ctx) =>
      setPlaybook(ctx, null, { rows: [{ rigor: 'standard', fixBy: 'fresh' }] }),
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
    engine.launch(workstream.id);
    await engine.runner.idle();
    engine.launch(workstream.id); // review rejects; the implement step reruns in the same lane
    await engine.runner.idle();
    expect(engine.adapter.prompts[2]?.prompt).toContain('1. The empty state has no test.');
    expect(engine.adapter.prompts[2]?.prompt).toContain(
      'The review step (Reviewer) rejected the work',
    );
    expect(step(workstream.id, 0)).toMatchObject({
      model: 'claude-opus-5-5',
      effort: 'medium',
      attempts: 1,
      reason:
        'escalated from claude-sonnet-5-5@high after the review step rejected it: the next rung of the default ladder, the top model of the capable tier at medium effort',
    });
    // A reviewer's send-back counts against the review rounds, not the attempts.
    expect(ws(workstream.id).attempt).toBe(0);
    engine.launch(workstream.id); // the second gate passed; review again
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
  });

  describe('when a review warns of a watched file', () => {
    const PROMPT = 'src/api/prompts/a.txt';
    const warnedApproval = (opId: string) => ({
      do: 'mcp' as const,
      tool: 'complete_step',
      args: {
        opId,
        summary: 'Looks right.',
        verdict: 'approve',
        findings: [{ blocking: false, text: 'The empty state has no test.' }],
        watchpointNotes: [{ path: PROMPT, note: '⚠ the prompt now contradicts the rule above it' }],
      },
    });
    const prompting = (opId: string, content: string) => [
      write(PROMPT, content),
      commit(opId, [PROMPT]),
      turn,
    ];
    const lookCards = () =>
      listInbox(engine.store.db, { states: ['OPEN'] }).filter(
        (item) => item.kind === InboxKind.Watchpoint,
      );

    it('sends the work back with the warning while its rounds last, then ships at the limit with the warning leading its row in Updates, and leading the card when the watchpoint holds', async () => {
      engine = await createTestEngine({
        Alpha: [
          prompting('op-flow-0601', 'one'),
          [warnedApproval('op-flow-0602'), turn],
          prompting('op-flow-0603', 'two'),
          [warnedApproval('op-flow-0604'), turn],
        ],
      });
      engine.state.write((ctx) =>
        setPlaybook(ctx, null, { rows: [{ rigor: 'standard', reviewRounds: 1 }] }),
      );
      const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
      engine.launch(workstream.id);
      await engine.runner.idle();
      engine.launch(workstream.id); // the review approves with a warning: a round is left, so it is sent back
      await engine.runner.idle();
      const [first] = step(workstream.id, 1)?.earlier ?? [];
      expect(step(workstream.id, 1)?.sentBack).toBe(1);
      expect(first).toMatchObject({ verdict: 'reject' });
      // A finding the reviewer sent does not hide the warning: it is a blocker the fix and round 2 read.
      expect((first ? blockingFindings(first) : []).map((f) => f.location)).toEqual([PROMPT]);
      expect(first?.summary).toContain(
        `1. WARNING ${PROMPT}: the prompt now contradicts the rule above it`,
      );
      expect(engine.adapter.prompts[2]?.prompt).toContain('the prompt now contradicts the rule');
      expect(lookCards()).toEqual([]);
      await until(workstream.id, (s) => s === 'DONE' || s === 'FAILED');
      // The second review warns again with no round left: the work ships, no card is raised, and Updates says why.
      expect(ws(workstream.id).state).toBe('DONE');
      expect(lookCards()).toEqual([]);
      const { updates } = createUpdatesService({
        state: engine.state,
        clock: engine.clock,
        connectedTeams: () => [],
      }).updates();
      expect(updates).toMatchObject([
        { unread: true, tasks: [{ concern: 'the prompt now contradicts the rule above it' }] },
      ]);
      // Were the watchpoint set to Hold, its card would lead with the same warning.
      engine.state.write((ctx) => {
        const task = getTask(ctx.tx, workstream.taskId);
        const detail = newestWatchpointRow(listEvidence(ctx.tx, workstream.id))?.detail;
        assert(detail);
        const held = detail.hits.map((hit) => ({
          ...hit,
          watchpoint: { ...hit.watchpoint, loudness: WatchpointLoudness.Hold },
        }));
        raiseLookCard(ctx, {
          workstreamId: workstream.id,
          projectId: task.projectId,
          detail: { ...detail, hits: held },
          landing: null,
        });
      });
      const [card, ...others] = lookCards();
      expect(others).toEqual([]);
      expect(card?.body).toMatch(
        new RegExp(`^Reviewer found a problem:\\n${PROMPT}: the prompt now contradicts`),
      );
      expect(card?.urgency).toBe(Urgency.High);
    });
  });

  const noVerdict = [turn, { do: 'await_message' as const, contains: RESULT_NUDGE }, turn];

  describe('a review session that ends without a verdict', () => {
    it('fails only when the rerun ends without a verdict too, and marks the step failed', async () => {
      engine = await createTestEngine({
        Alpha: [implement('op-flow-0023'), noVerdict, noVerdict],
      });
      const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
      await until(workstream.id, (s) => s === 'FAILED', 2);
      expect(ws(workstream.id)).toMatchObject({
        state: 'FAILED',
        failureReason:
          'The review step ended without calling complete_step: its last turn ended normally.',
        failureKind: 'no_result',
      });
      expect(listSessions(engine.store.db, workstream.id)).toHaveLength(3);
      expect(step(workstream.id, 1)?.status).toBe('failed');
      expect(listInbox(engine.store.db, { states: ['OPEN'] }).map((i) => i.kind)).toContain('flag');
      // A review that wrote nothing leaves no findings on the card.
      const card = listInbox(engine.store.db, { states: ['OPEN'] }).find((i) => i.kind === 'flag');
      expect(card?.detail?.['reviewRejection']).toBeUndefined();
    });

    it('runs the review once more by itself, gives each review its own rerun after the work is sent back, and the rerun can approve after the nudge with a verdict whose opId an earlier session already used', async () => {
      // Two incident reviews reused one readable opId: the daemon answered "Recorded" from the first
      // session's reply and wrote nothing, so the step failed for a verdict the reviewer had given.
      // The script waits for the exact nudge text, so a nudge that was never sent hangs the review.
      engine = await createTestEngine({
        Alpha: [
          implement('op-flow-0026'),
          noVerdict,
          [turn, { do: 'await_message', contains: RESULT_NUDGE }, reject('op-review-same'), turn],
          implement('op-flow-0028'),
          noVerdict,
          [turn, { do: 'await_message', contains: RESULT_NUDGE }, approve('op-review-same'), turn],
        ],
      });
      const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
      // The implement step, then the review: its rerun comes within the review's own launch.
      await until(workstream.id, () => false, 2);
      expect(listSessions(engine.store.db, workstream.id).length).toBeGreaterThanOrEqual(3);
      await until(workstream.id, (s) => s === 'DONE');
      expect(ws(workstream.id).state).toBe('DONE');
      expect(step(workstream.id, 1)?.result?.verdict).toBe('approve');
      expect(ws(workstream.id).steps.map((s) => s.status)).toEqual(['done', 'done']);
      expect(listSessions(engine.store.db, workstream.id).map((s) => s.exitReason)).toEqual(
        Array.from({ length: 6 }, () => 'step_done'),
      );
      expect(listInbox(engine.store.db, { states: ['OPEN'] }).map((i) => i.kind)).not.toContain(
        'flag',
      );
    });

    it('records a review follow-up as a non-blocking finding and files no task', async () => {
      engine = await createTestEngine({
        Alpha: [
          implement('op-flow-0031'),
          [
            {
              do: 'mcp' as const,
              tool: 'complete_step',
              args: {
                opId: 'op-review-follow-up',
                summary: 'Notes.',
                verdict: 'approve',
                followUps: [
                  {
                    title: 'The review card names the findings it was raised for',
                    description: 'The card body is empty when the notes have no numbering.',
                  },
                ],
              },
            },
            turn,
          ],
        ],
      });
      const { workstream, task } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
      await until(workstream.id, (s) => s === 'DONE');
      expect(listTasks(engine.store.db, engine.project.id).map((t) => t.id)).toEqual([task.id]);
      expect(step(workstream.id, 1)?.result?.findings?.map((f) => [f.blocking, f.text])).toEqual([
        [
          false,
          'The review card names the findings it was raised for: The card body is empty when the notes have no numbering.',
        ],
      ]);
    });
  });

  describe('a review session that runs low on context', () => {
    const handoff = (opId: string) => ({
      do: 'mcp' as const,
      tool: 'write_handoff',
      args: handoffArgs(opId, 'Check the empty state, then give the verdict'),
    });
    const lowOnContext = (opId: string) => [
      { do: 'context' as const, percentage: 75 },
      { do: 'await_message' as const, contains: 'write_handoff' },
      handoff(opId),
      turn,
    ];

    it('hands off with its findings so far, a fresh session continues from them, and a rerun after it continues from that handoff', async () => {
      engine = await createTestEngine(
        {
          Alpha: [
            implement('op-flow-0151'),
            lowOnContext('op-flow-0152'),
            noVerdict,
            [approve('op-flow-0153'), turn],
          ],
        },
        { handoffPct: 70, nudgePct: 90 },
      );
      const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
      await until(workstream.id, (s) => s === 'DONE', 2);
      expect(ws(workstream.id).state).toBe('DONE');
      expect(listSessions(engine.store.db, workstream.id).map((s) => s.exitReason)).toEqual([
        'step_done',
        'handoff',
        'step_done',
        'step_done',
      ]);
      const continued = engine.adapter.prompts[2]?.prompt ?? '';
      expect(continued).toContain('Continue from the handoff below');
      expect(continued).toContain('Next action: Check the empty state, then give the verdict');
      expect(continued).toContain('Your step: 2 of 2, review');
      expect(engine.adapter.prompts[3]?.prompt).toContain('Continue from the handoff below');
    });
  });

  it.each([
    {
      rounds: 0,
      commits: true,
      reason:
        'The review step rejected the work with 1 blocking finding, and this task allows no fix round',
    },
    { rounds: 0, commits: false, reason: null },
    {
      rounds: 1,
      commits: true,
      reason:
        'The review step still reports 1 blocking finding, after the work was sent back for changes 1 time in this attempt',
    },
    { rounds: 1, commits: false, reason: null },
  ])(
    'says how often review rejected the run (fix rounds: $rounds, commits: $commits)',
    async ({ rounds, commits, reason }) => {
      const sentBack = rounds === 0 ? [] : [[turn], [reject('op-flow-0503'), turn]];
      engine = await createTestEngine(
        {
          Alpha: [
            commits ? implement('op-flow-0501') : [turn],
            [reject('op-flow-0502'), turn],
            ...sentBack,
          ],
        },
        { workspaceMode: 'worktree' },
      );
      engine.state.write((ctx) =>
        setPlaybook(ctx, null, { rows: [{ rigor: 'standard', reviewRounds: rounds }] }),
      );
      // A batch's run works in the batch's folder, so its commits can be counted when it made none.
      const { batch, cleanup } = worktreeBatch(engine, { title: 'One task' });
      onTestFinished(cleanup);
      const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' }, batch.id);
      await until(workstream.id, (s) => s === 'FAILED');

      expect(ws(workstream.id)).toMatchObject({
        failureKind: commits ? 'rejected_at_limit' : 'nothing_built',
      });
      if (reason !== null) expect(ws(workstream.id).failureReason).toBe(reason);
      expect(listInbox(engine.store.db, { states: ['OPEN'] }).some((i) => i.kind === 'flag')).toBe(
        false,
      );
      expect(
        listEventsAfter(engine.store.db, 0, 1000)
          .filter((e) => e.data['key'] === `stopped-run:${workstream.id}`)
          .map((e) => e.data['line']),
      ).toEqual(['Working out why "Alpha" stopped']);
      engine.runner.parkStoppedRun(workstream.id, { why: 'Which list?', needs: 'answer' });
      const card = listInbox(engine.store.db, { states: ['OPEN'] }).find((i) => i.kind === 'flag');
      expect(card?.detail?.['brief']).toMatchObject({
        happened: 'Which list?',
        yours: 'Only you can answer this: put the answer in the note and try it again.',
      });
      // The finding itself stays readable on the card.
      expect(JSON.stringify(card)).toContain('The empty state has no test.');
      // 10db has had its tries, so the question is the builder's at once.
      expect(card?.detail?.['waitsUntil']).toBeUndefined();
    },
  );

  it('fixes a class once: its instances go back together, one found later joins that fix without a round, and joined fixes stop at a cap of their own', async () => {
    const instances = (opId: string, ...locations: string[]) => [
      {
        do: 'mcp' as const,
        tool: 'complete_step',
        args: {
          opId,
          summary: '1. A sudo spelling is missed.',
          verdict: 'reject',
          findings: locations.map((location) => ({
            blocking: true,
            class: 'sudo-spelling',
            location,
            text: 'This spelling runs sudo.',
          })),
        },
      },
      turn,
    ];
    engine = await createTestEngine({
      Alpha: [
        implement('op-class-0001'),
        instances('op-class-0002', 'src/api/a.ts:1', 'src/api/b.ts:2', 'src/api/c.ts:3'),
        [turn],
        instances('op-class-0003', 'src/api/d.ts:4'),
        [turn],
        instances('op-class-0004', 'src/api/e.ts:5'),
      ],
    });
    engine.state.write((ctx) =>
      setPlaybook(ctx, null, { rows: [{ rigor: 'standard', reviewRounds: 1 }] }),
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
    await until(workstream.id, () => step(workstream.id, 1)?.joinedFixes === 1);

    // Three instances were one send-back, whose fix is told the class once and every instance.
    const fix = engine.adapter.prompts[2]?.prompt ?? '';
    expect(fix.match(/Class sudo-spelling/g)).toHaveLength(1);
    expect(fix).toContain('Class sudo-spelling (3 instances): fix every instance');
    for (const at of ['1. src/api/a.ts:1', '2. src/api/b.ts:2', '3. src/api/c.ts:3'])
      expect(fix).toContain(at);
    // The reviewer checks the same list, and is not told to fix it.
    const recheck = engine.adapter.prompts[3]?.prompt ?? '';
    expect(recheck).toContain('Classes being fixed: sudo-spelling.');
    expect(recheck).toContain('Class sudo-spelling (3 instances):');
    expect(recheck).not.toContain('fix every instance');
    // The one round this task allows was used already, and the missed instance did not need another.
    expect(ws(workstream.id).state).not.toBe('FAILED');
    expect(step(workstream.id, 1)).toMatchObject({ sentBack: 1, joinedFixes: 1 });

    await until(workstream.id, (s) => s === 'FAILED');
    expect(ws(workstream.id)).toMatchObject({
      failureKind: 'rejected_at_limit',
      failureReason:
        'The review step keeps finding missed instances of sudo-spelling, after 1 more fix of what it had already sent back',
    });
  });

  describe('when the reviewer rejects an ordinary task at the retry limit', () => {
    const FINAL =
      '1. BLOCKING src/api/a.txt:3 the card hides what the reviewer found.\n   Show it.';
    const round = (n: number) => [
      n === 1 ? [write('src/api/a.txt'), commit('op-flow-0401', ['src/api/a.txt']), turn] : [turn],
      [reject(`op-flow-04${String(n)}0`, n === 4 ? FINAL : `1. NOTE round ${String(n)}`), turn],
    ];
    const failed = async () => {
      engine = await createTestEngine({
        Alpha: [
          ...[1, 2, 3, 4].flatMap(round),
          // After a retry: the implement step reruns, then the review approves.
          [turn],
          [approve('op-flow-0499'), turn],
        ],
      });
      engine.state.write((ctx) =>
        setPlaybook(ctx, null, { rows: [{ rigor: 'standard', reviewRounds: 3 }] }),
      );
      const { workstream, task } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
      await until(workstream.id, (s) => s === 'FAILED');
      return { workstream, task };
    };

    it('fails after the fix limit with a flag that carries the last review’s findings, keeps every round, and a retry hands the findings to the implement step', async () => {
      const { workstream, task } = await failed();
      // Nothing ships and no task is filed for the findings.
      expect(listTasks(engine.store.db, engine.project.id).map((t) => t.id)).toEqual([task.id]);
      expect(ws(workstream.id)).toMatchObject({
        state: 'FAILED',
        failureReason:
          'The review step still reports 1 blocking finding, after the work was sent back for changes 3 times in this attempt',
        failureKind: 'rejected_at_limit',
      });
      engine.runner.parkStoppedRun(workstream.id, {
        why: 'It hides the finding.',
        needs: 'nothing',
      });
      const card = listInbox(engine.store.db, { states: ['OPEN'] }).find((i) => i.kind === 'flag');
      const detail = ReviewCardDetail.parse(card?.detail?.['reviewRejection']);
      expect(detail.at).toBe(ws(workstream.id).steps[1]?.result?.at);
      expect(detail).toEqual({
        role: 'review',
        personaName: 'Reviewer',
        at: detail.at,
        findings: [{ severity: 'BLOCKING', location: null, text: FINAL }],
        summary: FINAL,
        structured: [
          {
            blocking: true,
            class: null,
            earlier: null,
            fromFix: true,
            location: null,
            newRisk: null,
            text: FINAL,
          },
        ],
      });
      // Every round the reviewer gave is kept.
      expect(reviewRounds(ws(workstream.id).steps).map((r) => r.result.summary)).toEqual([
        FINAL,
        '1. NOTE round 3',
        '1. NOTE round 2',
        '1. NOTE round 1',
      ]);
      expect(step(workstream.id, 1)?.sentBack).toBe(3);

      // Outside a batch the card still offers another try, with the note the lane is told.
      assert(card);
      expect(card.options.map((o) => o.label)).toEqual(['Retry', 'Later']);
      expect(card).toMatchObject({
        recommendation: null,
        detail: {
          retryNote: {
            choice: 'Retry',
            note: expect.stringContaining('the card hides what the reviewer found') as string,
          },
        },
      });

      // The builder's retry, answered on the card, goes to the implement step with the findings. The run is
      // in no batch, so nothing ships.
      const unshipped = () => assert.fail('a run in no batch ships nothing');
      createBatchCardAnswers({
        retry: (id, note) => void engine.retry(id, note),
        shipper: { shipAnyway: unshipped, shipWithout: unshipped },
      })(card, { choice: 'Retry' });
      expect(ws(workstream.id)).toMatchObject({
        state: 'QUEUED',
        stepIndex: 0,
        attempt: 0,
        nextAction: { kind: 'revise', reviewStep: 1, providerSessionId: null },
      });
      // The builder's retry stays fresh and owes no step up for a send-back that resumed.
      expect(step(workstream.id, 0)?.fixFresh).toBeUndefined();
      // The review has not run since the retry, so nothing it said before counts.
      expect(step(workstream.id, 1)?.sentBack).toBe(0);
      expect(reviewRounds(ws(workstream.id).steps)).toHaveLength(4);
      expect(step(workstream.id, 0)).toMatchObject({ status: 'running', result: null });
      await until(workstream.id, (s) => s === 'DONE');
      const prompt = engine.adapter.prompts.at(-2)?.prompt ?? '';
      expect(prompt).toContain('Your step: 1 of 2, implement');
      expect(prompt).toContain('rejected the work');
      expect(prompt).toContain('the card hides what the reviewer found');
      expect(ws(workstream.id).state).toBe('DONE');
    });
  });

  describe('a rigor change on a started task changes only the steps still to come', () => {
    const passing: GateResult = {
      exitCode: 0,
      durationMs: 1,
      tail: 'ok',
      logPath: '/dev/null',
      timedOut: false,
      aborted: false,
      blockedHosts: [],
    };
    const setRigor = (taskId: Parameters<typeof patchTask>[1], rigor: Rigor) =>
      engine.state.write((ctx) => patchTask(ctx, taskId, { rigor }));
    /** An engine whose gate waits for `release()`, after telling the test it started. */
    const heldGate = async (script: FakeScriptBook) => {
      let release: () => void = () => undefined;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started: () => void = () => undefined;
      const gateStarted = new Promise<void>((resolve) => {
        started = resolve;
      });
      engine = await createTestEngine(
        script,
        { gateCommand: 'true' },
        {
          gate: {
            run: async () => {
              started();
              await released;
              return passing;
            },
          },
        },
      );
      return { release, gateStarted };
    };

    it('gives a Light task patched to Standard while its gate runs a Review instead of done', async () => {
      const held = await heldGate({
        Alpha: [implement('op-replan-0011'), [approve('op-replan-0012'), turn]],
      });
      const { task, workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'light' });
      engine.launch(workstream.id);
      await held.gateStarted;
      setRigor(task.id, 'standard');
      held.release();
      await engine.runner.idle();
      expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', stepIndex: 1 });
      expect(ws(workstream.id).steps.map((s) => s.role)).toEqual(['implement', 'review']);
      expect(step(workstream.id, 1)).toMatchObject({ reviewRounds: 1 });
      expect(ws(workstream.id).model).toBe(step(workstream.id, 1)?.model);
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(ws(workstream.id).state).toBe('DONE');
    });

    it('gives a Careful task raised to Critical while it builds a Plan review before Implement resumes, and a QA', async () => {
      const held = await heldGate({
        Alpha: [
          [plan('op-raise-0001', '1. Write a.'), turn],
          implement('op-raise-0002'),
          [approve('op-raise-0003'), turn],
          implement('op-raise-0004'),
          [approve('op-raise-0005'), turn],
          [approve('op-raise-0006'), turn],
        ],
      });
      engine.state.write((ctx) =>
        setPlaybook(ctx, null, { rows: [{ rigor: 'critical', approvesPlan: false }] }),
      );
      const { task, workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'careful' });
      expect(ws(workstream.id).steps.map((s) => s.role)).toEqual(['plan', 'implement', 'review']);
      engine.launch(workstream.id);
      await held.gateStarted;
      setRigor(task.id, 'critical');
      held.release();
      await engine.runner.idle();
      expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', stepIndex: 1 });
      expect(ws(workstream.id).steps.map((s) => s.role)).toEqual([
        'plan',
        'plan_review',
        'implement',
        'review',
        'qa',
      ]);
      expect(step(workstream.id, 1)?.reason).toContain('rigor was raised to Critical');
      const notice = listEventsAfter(engine.store.db, 0, 1000).find(
        (e) => e.data['key'] === `steps-added:${workstream.id}`,
      );
      expect(notice?.data['body']).toContain('Plan Review runs before Build continues');
      await until(workstream.id, (s) => s === 'DONE');
      expect(ws(workstream.id).state).toBe('DONE');
      expect(engine.adapter.prompts).toHaveLength(6);
    });

    it('keeps the steps of a run whose rigor is lowered while it builds', async () => {
      const held = await heldGate({
        Alpha: [[plan('op-lower-0001', 'P'), turn], implement('op-lower-0002')],
      });
      const { task, workstream } = engine.addTask('Alpha', ['api'], [], {
        rigor: 'critical',
        criteria: 4,
      });
      engine.launch(workstream.id);
      await held.gateStarted;
      setRigor(task.id, 'light');
      held.release();
      await engine.runner.idle();
      expect(ws(workstream.id).steps.map((s) => s.role)).toEqual([
        'plan',
        'implement',
        'review',
        'qa',
      ]);
    });
  });

  it('goes from an approving review to DONE with no QA session when only Markdown changed', async () => {
    engine = await createTestEngine({
      Alpha: [
        [plan('op-docs-0001', '1. Write src/api/a.md.'), turn],
        [write('src/api/a.md', '# A design'), commit('op-docs-0002', ['src/api/a.md']), turn],
        [approve('op-docs-0003'), turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'critical', criteria: 4 });
    expect(ws(workstream.id).steps.map((s) => s.role)).toEqual([
      'plan',
      'implement',
      'review',
      'qa',
    ]);
    await until(workstream.id, (s) => s === 'DONE');
    expect(ws(workstream.id).state).toBe('DONE');
    // The QA step leaves the plan, as a step an existing rule skips never enters it, and no QA session ran.
    expect(ws(workstream.id).steps.map((s) => s.role)).toEqual(['plan', 'implement', 'review']);
    expect(engine.adapter.prompts).toHaveLength(3);
    const reasons = listEventsAfter(engine.store.db, 0, 1000)
      .filter((e) => e.type === 'workstream.changed' && e.entityId === workstream.id)
      .map((e) => e.data['reason']);
    expect(reasons).toContain('review approved; QA skipped: only docs changed');
  });

  it('gives the implementer the plan, and still runs QA when a commit changes a file that is not Markdown', async () => {
    engine = await createTestEngine({
      Alpha: [
        [plan('op-docs-0011', '1. Write both.'), turn],
        [
          write('src/api/a.md', '# A design'),
          write('src/api/b.txt', 'code'),
          commit('op-docs-0012', ['src/api/a.md', 'src/api/b.txt']),
          turn,
        ],
        [approve('op-docs-0013'), turn],
        [approve('op-docs-0014'), turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'critical', criteria: 4 });
    await until(workstream.id, (s) => s === 'DONE');
    expect(ws(workstream.id).state).toBe('DONE');
    expect(ws(workstream.id).steps.map((s) => s.role)).toEqual([
      'plan',
      'implement',
      'review',
      'qa',
    ]);
    expect(engine.adapter.prompts).toHaveLength(4);
    expect(engine.adapter.prompts[1]?.prompt).toContain('1. Write both.');
  });

  it('fails a sent-back plan that ends without a new result instead of reusing the old one', async () => {
    engine = await createTestEngine({
      Alpha: [
        [plan('op-flow-0111', 'PLAN ONE'), turn],
        [reject('op-flow-0112', 'Needs more.'), turn],
        [turn, { do: 'await_message', contains: RESULT_NUDGE }, turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha', ['api'], [], {
      rigor: 'critical',
      criteria: 4,
      riskTags: ['security'],
    });
    await until(workstream.id, (s) => s === 'FAILED');
    expect(ws(workstream.id).failureReason).toBe(
      'The plan step ended without calling complete_step: its last turn ended normally.',
    );
  });

  describe('a run whose commits were reverted, retried before its implement step', () => {
    const REVERT = 'a'.repeat(40);
    const REDO = 'Redo the work and commit it with the commit tool';
    const leaveOut = (id: WorkstreamId) => {
      engine.state.write((ctx) => {
        setWorkstreamNotice(ctx, id, {
          key: LEFT_OUT_NOTICE_KEY,
          tone: 'info',
          line: 'Left out of the pull request: its commit was reverted',
          body: `This run failed, and you chose Ship without it.\n\n${REVERT_COMMIT_LINE}${REVERT}`,
        });
      });
    };
    const promptFor = (step: string) =>
      engine.adapter.prompts.find((p) => p.prompt.includes(`Your step: ${step}`))?.prompt ?? '';
    const lastPromptFor = (step: string) =>
      engine.adapter.prompts.findLast((p) => p.prompt.includes(`Your step: ${step}`))?.prompt ?? '';

    it('tells the implement step when Retry restarted the plan step', async () => {
      engine = await createTestEngine({
        Alpha: [
          [turn, { do: 'await_message', contains: RESULT_NUDGE }, turn],
          [plan('op-told-0001'), turn],
          implement('op-told-0002'),
          [approve('op-told-0003'), turn],
          [approve('op-told-0004'), turn],
        ],
      });
      const { workstream } = engine.addTask('Alpha', ['api'], [], {
        rigor: 'critical',
        criteria: 4,
      });
      await until(workstream.id, (s) => s === 'FAILED');
      leaveOut(workstream.id);
      engine.retry(workstream.id);
      await until(workstream.id, (s) => s === 'DONE');
      const planning = lastPromptFor('1 of 4, plan');
      expect(planning).toContain(REVERT);
      expect(planning).not.toContain(REDO);
      const building = promptFor('2 of 4, implement');
      expect(building).toContain(REVERT);
      expect(building).toContain(REDO);
      expect(building).toContain('Address it, commit, and end your turn.');
    });

    it('tells the implement step when Retry went back to the plan after a plan review at the limit', async () => {
      engine = await createTestEngine({
        Alpha: [
          [plan('op-told-0011'), turn],
          [reject('op-told-0012', 'Needs more.'), turn],
          [plan('op-told-0013'), turn],
          [approve('op-told-0014'), turn],
          implement('op-told-0015'),
          [approve('op-told-0016'), turn],
          [approve('op-told-0017'), turn],
        ],
      });
      const { workstream } = engine.addTask('Alpha', ['api'], [], {
        rigor: 'critical',
        criteria: 4,
        riskTags: ['security'],
      });
      // No rounds: the plan review's first rejection is already at the limit.
      engine.state.write((ctx) =>
        setPlaybook(ctx, null, { rows: [{ rigor: 'critical', reviewRounds: 0 }] }),
      );
      await until(workstream.id, (s) => s === 'FAILED');
      expect(ws(workstream.id).stepIndex).toBe(1);
      leaveOut(workstream.id);
      expect(engine.retry(workstream.id).stepIndex).toBe(0);
      await until(workstream.id, (s) => s === 'DONE');
      expect(lastPromptFor('1 of 5, plan')).not.toContain(REDO);
      expect(promptFor('2 of 5, plan_review')).not.toContain(REDO);
      const building = promptFor('3 of 5, implement');
      expect(building).toContain(REVERT);
      expect(building).toContain(REDO);
    });
  });

  it('resumes the step it was on after a crash, and never gives a later step an earlier step’s handoff', async () => {
    engine = await createTestEngine({
      Alpha: [
        [
          { do: 'context', percentage: 75 },
          { do: 'await_message', contains: 'write_handoff' },
          {
            do: 'mcp',
            tool: 'write_handoff',
            args: handoffArgs('op-flow-0081', 'Commit the file'),
          },
          turn,
        ],
        implement('op-flow-0082'),
        [{ do: 'crash', message: 'boom' }],
        [{ do: 'crash', message: 'boom again' }],
        [approve('op-flow-0083'), turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
    // Run up to the review's first crash: the lane waits on the review step to resume it.
    for (let i = 0; i < 10 && ws(workstream.id).nextAction.kind !== 'resume'; i += 1) {
      engine.launch(workstream.id);
      await engine.runner.idle();
    }
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      stepIndex: 1,
      nextAction: { kind: 'resume' },
    });
    await until(workstream.id, (s) => s === 'DONE');
    // The crashed review is resumed in its own conversation.
    const sessions = listSessions(engine.store.db, workstream.id);
    expect(engine.adapter.prompts[3]).toMatchObject({ resume: sessions[2]?.providerSessionId });
    // The review crashed twice: once resumed, then started fresh. A fresh review starts, not continues.
    expect(engine.adapter.prompts[4]?.prompt).not.toContain('Continue from the handoff');
    expect(engine.adapter.prompts[4]?.prompt).toContain('Your step: 2 of 2, review');
    expect(engine.adapter.prompts[4]?.prompt).not.toContain('Commit the file');
    // The implementer's handoff reached the implement step's own continuation.
    expect(engine.adapter.prompts[1]?.prompt).toContain('Commit the file');
  });

  it('posts a notice for a read-only step that leaves changes in its claims, and the flow still completes', async () => {
    engine = await createTestEngine({
      Alpha: [
        implement('op-flow-0101'),
        [
          { do: 'background', tasks: ['notes'] },
          { do: 'await_signal', name: 'noted' },
          { do: 'background', tasks: [] },
          approve('op-flow-0102'),
          turn,
        ],
      ],
    });
    const { workstream } = engine.addTask('Alpha', ['api'], [], { rigor: 'standard' });
    engine.launch(workstream.id);
    await engine.runner.idle();
    engine.launch(workstream.id);
    await waitFor(() => engine.adapter.prompts.length === 2 || undefined);
    // The review session's own change, by a command it left running: it lands inside the claim after
    // the implement step committed.
    mkdirSync(join(engine.repoPath, 'src/api'), { recursive: true });
    writeFileSync(join(engine.repoPath, 'src/api/review-note.txt'), 'x');
    engine.adapter.signal('noted');
    await engine.runner.idle();

    expect(ws(workstream.id).state).toBe('DONE');
    expect(
      listInbox(engine.store.db, { states: ['OPEN'] }).filter((i) => i.kind === 'flag'),
    ).toEqual([]);
    expect(noticesPosted(engine.store.db)).toMatchObject([
      {
        key: `left-changes:${workstream.id}:review`,
        tone: 'warning',
        line: 'The review step left changes in its claims',
        body: 'src/api/review-note.txt',
        projectId: engine.project.id,
        taskId: ws(workstream.id).taskId,
      },
    ]);
  });
});
