import {
  PassId,
  PassTurnId,
  ProjectId,
  ScreenKind,
  TaskId,
  TaskPageReportId,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  CAPTURE_IDLE,
  captureStep,
  StoryRun,
  type CaptureEvent,
  type CaptureQueue,
  type CaptureRequest,
} from './capture-queue';

const PROJECT = ProjectId.parse('prj_01a1bcfc-6760-72bb-9bb9-307bec92f4b2');
const DONE = TaskId.parse('tsk_01a211e7-b525-77f9-b4df-15807de63915');
const WAITING = TaskId.parse('tsk_01a211e7-b527-75b7-8105-27cf5cdf4d61');
const LAUNCHING = TaskId.parse('tsk_01a21198-7ab8-736a-a032-f2cfe15ca221');
const TURN = PassTurnId.parse('ptn_01a211e7-b528-7363-8ca4-d77edb3309d8');

const after = (taskId: TaskId) =>
  ({ kind: ScreenKind.After, projectId: PROJECT, passId: null, taskId, turnId: null }) as const;

const run = (queue: CaptureQueue, events: readonly CaptureEvent[]): CaptureQueue =>
  events.reduce((q, event) => captureStep(q, event).queue, queue);

describe('the capture queue while the browser is being fetched', () => {
  it("keeps the afters start-up's catch-up asks, and starts a launching task's before ahead of them once ready", () => {
    // A queued after outlives a fetch that begins; start-up asks its catch-up while the fetch runs, and
    // a task launched then asks its before, which its launch waits on only so long.
    const queue = run(CAPTURE_IDLE, [
      { kind: 'browser', state: 'ready' },
      { kind: 'ask', request: after(WAITING) },
      { kind: 'browser', state: 'fetching' },
      { kind: 'ask', request: after(DONE) },
      {
        kind: 'ask',
        request: {
          kind: ScreenKind.Turn,
          projectId: PROJECT,
          passId: null,
          taskId: DONE,
          turnId: TURN,
        },
      },
      {
        kind: 'ask',
        request: {
          kind: ScreenKind.Before,
          projectId: PROJECT,
          passId: null,
          taskId: LAUNCHING,
          turnId: null,
        },
      },
    ]);
    expect(captureStep(queue, { kind: 'start' }).started).toBeNull();
    const ready = run(queue, [{ kind: 'browser', state: 'ready' }]);
    expect(ready.waiting.map((r) => [r.kind, r.taskId])).toEqual([
      [ScreenKind.After, WAITING],
      [ScreenKind.After, DONE],
      [ScreenKind.Before, LAUNCHING],
    ]);
    const first = captureStep(ready, { kind: 'start' });
    expect(first.started).toMatchObject({ kind: ScreenKind.Before, taskId: LAUNCHING });
    const second = captureStep(captureStep(first.queue, { kind: 'done' }).queue, { kind: 'start' });
    expect(second.started).toEqual(after(WAITING));
  });
});

describe('the capture queue with story requests', () => {
  const PASS = PassId.parse('pas_01a1bcfc-6760-72bb-9bb9-307bec92f4b3');
  const REPORT = TaskPageReportId.parse('tpr_01a1bcfc-6760-72bb-9bb9-307bec92f4b4');
  const story = (
    kind: typeof StoryRun.Rehearsal | typeof StoryRun.Replay,
    taskId: TaskId,
    extra: Partial<CaptureRequest> = {},
  ): CaptureRequest => ({
    kind,
    projectId: PROJECT,
    passId: null,
    taskId,
    turnId: null,
    ...(kind === StoryRun.Rehearsal ? { reportId: REPORT } : {}),
    ...extra,
  });
  const before = (taskId: TaskId): CaptureRequest => ({
    kind: ScreenKind.Before,
    projectId: PROJECT,
    passId: null,
    taskId,
    turnId: null,
  });
  const ready: CaptureQueue = { ...CAPTURE_IDLE, browser: 'ready' };
  const loadingWith = (r: CaptureRequest, waiting: CaptureRequest[] = []): CaptureQueue => ({
    ...ready,
    loading: r,
    waiting,
  });
  const names = (rs: readonly CaptureRequest[]) => rs.map((r) => `${r.kind}:${r.taskId}`);

  interface Row {
    readonly name: string;
    readonly from: CaptureQueue;
    readonly event: CaptureEvent;
    readonly waiting: readonly string[];
    readonly abort: boolean;
    readonly dropped: readonly string[];
  }
  it.each<Row>([
    {
      name: 'a before aborts a loading replay and the replay waits right behind it',
      from: loadingWith(story(StoryRun.Replay, DONE)),
      event: { kind: 'ask', request: before(LAUNCHING) },
      waiting: [`replay:${DONE}`, `before:${LAUNCHING}`],
      abort: true,
      dropped: [],
    },
    {
      name: 'a newer rehearsal of one report replaces the waiting one',
      from: { ...ready, waiting: [story(StoryRun.Rehearsal, DONE)] },
      event: { kind: 'ask', request: story(StoryRun.Rehearsal, DONE) },
      waiting: [`rehearsal:${DONE}`],
      abort: false,
      dropped: [`rehearsal:${DONE}`],
    },
    {
      name: 'a rehearsal asked while its pass holds comes back dropped',
      from: { ...ready, holding: [PASS] },
      event: {
        kind: 'ask',
        request: story(StoryRun.Rehearsal, DONE, { passId: PASS }),
      },
      waiting: [],
      abort: false,
      dropped: [`rehearsal:${DONE}`],
    },
    {
      name: 'a replay asked while the queue is closed comes back dropped',
      from: { ...ready, closed: true },
      event: { kind: 'ask', request: story(StoryRun.Replay, DONE) },
      waiting: [],
      abort: false,
      dropped: [`replay:${DONE}`],
    },
    {
      name: 'a pass holding drops its waiting replay while an after loads',
      from: loadingWith(after(WAITING), [story(StoryRun.Replay, DONE, { passId: PASS })]),
      event: { kind: 'pass_holding', passId: PASS },
      waiting: [],
      abort: false,
      dropped: [`replay:${DONE}`],
    },
    {
      name: 'the lane going idle aborts its loading rehearsal and leaves its replay',
      from: loadingWith(story(StoryRun.Rehearsal, DONE), [story(StoryRun.Replay, DONE)]),
      event: { kind: 'lane_idle', taskId: DONE },
      waiting: [`replay:${DONE}`],
      abort: true,
      dropped: [`rehearsal:${DONE}`],
    },
    {
      name: 'a refused browser drops a waiting replay',
      from: { ...ready, waiting: [story(StoryRun.Replay, DONE)] },
      event: { kind: 'browser', state: 'refused' },
      waiting: [],
      abort: false,
      dropped: [`replay:${DONE}`],
    },
  ])('$name', ({ from, event, waiting, abort, dropped }) => {
    const out = captureStep(from, event);
    expect(names(out.queue.waiting)).toEqual(waiting);
    expect(out.abort).toBe(abort);
    expect(names(out.dropped)).toEqual(dropped);
  });

  it('starts a before, then a rehearsal, then the rest', () => {
    const queue: CaptureQueue = {
      ...ready,
      waiting: [
        after(WAITING),
        story(StoryRun.Replay, DONE),
        story(StoryRun.Rehearsal, DONE),
        before(LAUNCHING),
      ],
    };
    const order: string[] = [];
    let q = queue;
    for (let i = 0; i < 4; i++) {
      const started = captureStep(q, { kind: 'start' });
      order.push(started.started?.kind ?? 'none');
      q = captureStep(started.queue, { kind: 'done' }).queue;
    }
    expect(order).toEqual([
      ScreenKind.Before,
      StoryRun.Rehearsal,
      ScreenKind.After,
      StoryRun.Replay,
    ]);
  });
});
