import { GoalId, GoalState, GoalSummaryDto, PersonId, ProjectId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { groupGoals } from './goal-status';

// Value: protects=the Factory goal list's order: failed, then waiting on you, then moving, then not
// started, with done goals split out and folded; fails_when=a status is reordered or a tie isn't
// broken by which goal changed most recently; why_new=a pure ordering rule (core: rule tables),
// replacing a rendered-component test of the same order; no_claim=what each status's row draws.
const digest = (status: GoalSummaryDto['digest']['status']): GoalSummaryDto['digest'] =>
  GoalSummaryDto.shape.digest.parse({
    goalId: 'gol_01a1f55d-74d4-7632-9c3a-d5293f6efd10',
    status,
    since: null,
    progress: { merged: 0, inReview: 0, total: 1, cancelled: [] },
    openPullRequests: 0,
    workingNow: [],
    team: [],
    waitingOn: { recent: [], earlier: [] },
    waitingOnSomeone: [],
    next: null,
    deviations: { recent: [], earlier: [] },
    decisions: { recent: [], earlier: [] },
    cost: { tokens: 0, dollars: null, sessions: 0 },
    ungrouped: null,
  });

const summary = (title: string, status: GoalSummaryDto['digest']['status'], updatedAt: string) =>
  GoalSummaryDto.parse({
    goal: {
      id: GoalId.parse('gol_01a1f55d-74d4-7632-9c3a-d5293f6efd10'),
      projectId: ProjectId.parse('prj_01a1f55d-74d4-7632-9c3a-d5293f6efd10'),
      title,
      objective: 'x',
      caresMost: null,
      description: '',
      ownerId: PersonId.parse('psn_01a1f55d-74d4-7632-9c3a-d5293f6efd10'),
      state: GoalState.Running,
      budget: null,
      criteria: [],
      taskIds: [],
      createdAt: updatedAt,
      updatedAt,
    },
    digest: digest(status),
    newItems: 0,
  });

describe('groupGoals', () => {
  it('orders open goals failed, waiting on you, running, shipping, not started, and folds done ones apart, newest first', () => {
    const goals = [
      summary('Finished', 'done', '2026-11-19T01:00:00.000Z'),
      summary('Idle', 'not_started', '2026-11-19T01:00:00.000Z'),
      summary('Busy older', 'running', '2026-11-19T01:00:00.000Z'),
      summary('Busy newer', 'running', '2026-11-19T02:00:00.000Z'),
      summary('Asking', 'waiting_on_you', '2026-11-19T01:00:00.000Z'),
      summary('Broken', 'failed', '2026-11-19T01:00:00.000Z'),
      summary('Landing', 'shipping', '2026-11-19T01:00:00.000Z'),
    ];
    const { open, done } = groupGoals(goals);
    expect(open.map((g) => g.goal.title)).toEqual([
      'Broken',
      'Asking',
      'Busy newer',
      'Busy older',
      'Landing',
      'Idle',
    ]);
    expect(done.map((g) => g.goal.title)).toEqual(['Finished']);
  });
});
