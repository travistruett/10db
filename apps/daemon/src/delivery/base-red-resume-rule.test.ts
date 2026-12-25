import { describe, expect, it } from 'vitest';
import {
  onTurnHeldAgain,
  onTurnPassed,
  pickTurn,
  resumeDecision,
  type HeldRun,
} from './base-red-resume-rule';

describe('resuming runs held on a red base (spec §9, second table)', () => {
  it.each([
    [
      'T is where the run was held',
      { heldAt: 'a', tip: 'a', keys: ['k'], redAtTip: null },
      'waits',
    ],
    [
      'T is where it was held, whatever is recorded',
      { heldAt: 'a', tip: 'a', keys: ['k'], redAtTip: ['x'] },
      'waits',
    ],
    [
      'a red record at T holds every key',
      { heldAt: 'a', tip: 'b', keys: ['k1', 'k2'], redAtTip: ['k2', 'k1', 'k3'] },
      'move',
    ],
    [
      'a red record at T misses a key',
      { heldAt: 'a', tip: 'b', keys: ['k1', 'k2'], redAtTip: ['k1'] },
      'due',
    ],
    ['T moved, no record at T', { heldAt: 'a', tip: 'b', keys: ['k'], redAtTip: null }, 'due'],
    ['the run holds no readable key', { heldAt: 'a', tip: 'b', keys: [], redAtTip: ['k'] }, 'due'],
  ] as const)('%s: %s', (_name, input, expected) => {
    expect(resumeDecision(input)).toBe(expected);
  });

  const run = (id: string, lastGateAt: string, keys: string[]): HeldRun => ({
    id,
    lastGateAt,
    keys,
  });

  it('the run whose last gate is oldest takes the turn', () => {
    const due = [run('b', '2026-12-01T10:00:00Z', ['k']), run('a', '2026-12-01T09:00:00Z', ['k'])];
    expect(pickTurn(due)?.id).toBe('a');
    expect(pickTurn([])).toBeNull();
  });

  it('a pass releases every other run, and a re-hold moves the runs its keys cover', () => {
    const others = [run('a', '1', ['k1']), run('b', '2', ['k1', 'k2']), run('c', '3', ['k3'])];
    expect(onTurnPassed(others).map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(onTurnHeldAgain(others, ['k1', 'k2']).map((r) => r.id)).toEqual(['a', 'b']);
  });
});
