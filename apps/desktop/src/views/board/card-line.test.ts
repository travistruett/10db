import { mintId, type InboxItemId, type NextAction, type TaskId } from '@10db/contracts';
import { expect, it } from 'vitest';
import { batchDto, taskDto, workstreamDto } from '../../test/fixtures';
import { cardLine, type CardLineInput } from './card-line';
import { shownStatus } from './column-of';

const BLOCKER: TaskId = mintId('Task');
const CARD: InboxItemId = mintId('InboxItem');
const AT = '2026-10-13T12:00:00.000Z';

const input = (over: Partial<CardLineInput>): CardLineInput => ({
  task: taskDto(),
  run: undefined,
  batch: undefined,
  batches: [],
  startNote: null,
  place: undefined,
  autoStart: false,
  names: new Map([[BLOCKER, 'Review links']]),
  evals: [],
  ...over,
});
const waitsFor = (hold: 'unfinished' | 'failed') =>
  taskDto({ unmetDependencies: [{ taskId: BLOCKER, title: 'The whole long title', hold }] });
const run = workstreamDto;
const shipped = (checks: 'pending' | 'failing') =>
  batchDto({
    state: 'SHIPPED',
    prUrl: 'https://github.com/acme/widgets/pull/7',
    pr: {
      state: 'open',
      checks,
      failingChecks: checks === 'failing' ? [{ name: 'unit', url: null }] : [],
      checkedAt: AT,
      unknownReason: null,
    },
  });
/** A root whose required check failed, with a warning about it, and the batch 10db made to fix it. */
const failedRoot = {
  ...shipped('failing'),
  prRequired: {
    state: 'failing' as const,
    failing: [{ name: 'unit', link: null, jobId: null, runId: null, description: null }],
    pending: [],
    cancelled: [],
  },
  notices: [{ key: 'checks', tone: 'warning' as const, line: 'Could not run it again', body: '' }],
};
const ciFix = batchDto({
  id: mintId('Batch'),
  projectId: failedRoot.projectId,
  state: 'OPEN',
  ciFixOf: failedRoot.id,
});
const baseRed: NextAction = {
  kind: 'base_red',
  inboxId: CARD,
  heldAt: 'abc',
  branch: 'main',
  keys: [],
};

it.each<[string, Partial<CardLineInput>, string | null, string?]>([
  ['a task that can start', {}, null],
  [
    'a dependency by its short name',
    { task: waitsFor('unfinished') },
    'After Review links',
    'gray',
  ],
  ['a dependency that ended', { task: waitsFor('failed') }, 'Waits on a failed task', 'orange'],
  [
    'a dependency before a place in line',
    { task: waitsFor('unfinished'), run: run({ state: 'QUEUED' }), place: 2 },
    'After Review links',
    'gray',
  ],
  ['a place in line', { run: run({ state: 'QUEUED' }), place: 1 }, 'Next in line', 'gray'],
  ['a question', { run: run({ state: 'WAITING_HUMAN' }) }, 'Asks you a question', 'yellow'],
  [
    'a red base, which asks nothing',
    { run: run({ state: 'WAITING_HUMAN', nextAction: baseRed }) },
    'Waiting for main to be fixed',
    'gray',
  ],
  [
    'someone asked in Slack',
    { run: run({ state: 'WAITING_HUMAN', waitingOn: { names: ['Mark'], since: AT } }) },
    'Asked Mark in Slack',
    'gray',
  ],
  [
    'someone asked in Slack by a run held on its branch',
    {
      run: run({
        state: 'HELD',
        nextAction: {
          kind: 'held',
          cause: 'one_way_door',
          inboxId: CARD,
          providerSessionId: null,
        },
        waitingOn: { names: ['Mark'], since: AT },
      }),
    },
    'Asked Mark in Slack',
    'gray',
  ],
  [
    'a failure of a known kind',
    { run: run({ state: 'FAILED', failureKind: 'gate_failed' }) },
    'Checks keep failing',
    'red',
  ],
  [
    'a failure of an unknown kind',
    { run: run({ state: 'FAILED', failureKind: 'from_a_newer_daemon' }) },
    'Stopped with a problem',
    'red',
  ],
  [
    'work that did not ship',
    { run: run({ state: 'DONE' }), batch: batchDto({ state: 'FAILED', failure: 'base_conflict' }) },
    "Didn't ship: conflicts with the base branch",
    'red',
  ],
  [
    'checks under way',
    { run: run({ state: 'DONE' }), batch: shipped('pending') },
    'Checks running',
    'gray',
  ],
  [
    'a failed check',
    { run: run({ state: 'DONE' }), batch: shipped('failing') },
    '1 check failed',
    'red',
  ],
  [
    'a fix under way, over a warning about the same check',
    { run: run({ state: 'DONE' }), batch: failedRoot, batches: [failedRoot, ciFix] },
    'Fixing failed checks',
    'blue',
  ],
  [
    'a refused start over everything',
    {
      run: run({ state: 'FAILED' }),
      startNote: { kind: 'refused', line: 'Your folder is dirty', inbox: true },
    },
    'Your folder is dirty',
    'red',
  ],
])('says %s', (_, over, text, color) => {
  const line = cardLine(input(over));
  expect(line?.text ?? null).toBe(text);
  expect(line?.color).toBe(color);
});

it('keeps a stopped task that goes on by itself out of Needs you', () => {
  const task = taskDto({ boardStatus: 'blocked' });
  const status = (over: Parameters<typeof run>[0]) => shownStatus(task, run(over));
  expect(status({ state: 'WAITING_HUMAN' })).toBe('blocked');
  expect(status({ state: 'FAILED' })).toBe('blocked');
  expect(status({ state: 'HELD' })).toBe('blocked');
  expect(status({ state: 'PAUSED_LIMIT' })).toBe('in_progress');
  expect(status({ state: 'WAITING_HUMAN', nextAction: baseRed })).toBe('in_progress');
  expect(status({ state: 'WAITING_HUMAN', waitingOn: { names: ['Mark'], since: AT } })).toBe(
    'in_progress',
  );
});
