import {
  BoardStatus,
  LinearTransition,
  TaskStatus,
  WorkstreamState,
  type LinearTransition as Transition,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { changeLine, taskTransition } from './reconcile';

describe('the daily Linear check', () => {
  it("reads the step a linked issue should be at from its task's state", () => {
    const open = { status: TaskStatus.Open, boardStatus: BoardStatus.InProgress };
    const done = { status: TaskStatus.Done, boardStatus: BoardStatus.Done };
    const table: [Parameters<typeof taskTransition>[0], Transition | null][] = [
      [{ ...open, run: WorkstreamState.Running, landed: false }, LinearTransition.Started],
      [{ ...open, run: WorkstreamState.Verifying, landed: false }, LinearTransition.Started],
      [{ ...open, run: WorkstreamState.WaitingHuman, landed: false }, LinearTransition.Waiting],
      [{ ...open, run: WorkstreamState.Failed, landed: false }, LinearTransition.Failed],
      [{ ...open, run: WorkstreamState.Cancelled, landed: false }, LinearTransition.Cancelled],
      // Shipped with its pull request open, whatever its run says.
      [
        { ...open, boardStatus: BoardStatus.InReview, run: WorkstreamState.Done, landed: false },
        LinearTransition.Review,
      ],
      [{ ...done, run: WorkstreamState.Done, landed: true }, LinearTransition.Landed],
      // Done with no landing told: its batch has not shipped, so nothing says where the issue belongs.
      [{ ...done, run: WorkstreamState.Done, landed: false }, null],
      // Not started, set aside or never run: the issue is the builder's to place.
      [{ ...open, run: WorkstreamState.Queued, landed: false }, null],
      // A builder's hold stays theirs to place; a run held on its branch waits on a card, as WAITING_HUMAN did.
      [{ ...open, run: WorkstreamState.Held, landed: false }, null],
      [
        { ...open, run: WorkstreamState.Held, onBranch: true, landed: false },
        LinearTransition.Waiting,
      ],
      [{ ...open, run: null, landed: false }, null],
      [
        { ...open, status: TaskStatus.Cancelled, run: WorkstreamState.Running, landed: false },
        LinearTransition.Cancelled,
      ],
    ];
    for (const [input, expected] of table) expect(taskTransition(input)).toBe(expected);
  });

  it('names every issue a sweep changed in one line', () => {
    expect(changeLine([{ issue: 'AMP-1', set: { state: 'In Review', label: 'Ready' } }])).toBe(
      "The daily Linear check moved 1 issue back to its task's state: AMP-1 to In Review with the label Ready.",
    );
    expect(
      changeLine([
        { issue: 'AMP-1', set: { state: 'In Progress', label: null } },
        { issue: 'AMP-2', set: { state: null, label: 'Waiting for Input' } },
      ]),
    ).toBe(
      "The daily Linear check moved 2 issues back to their tasks' state: AMP-1 to In Progress, AMP-2 given the label Waiting for Input.",
    );
  });
});
