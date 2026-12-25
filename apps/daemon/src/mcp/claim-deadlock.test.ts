import { ClaimKind, InboxOption, type WorkstreamId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { deadlockAnswers } from './claim-deadlock';

const alpha = 'ws_alpha' as WorkstreamId;
const beta = 'ws_beta' as WorkstreamId;

describe('deadlockAnswers', () => {
  it('offers a yield and a cancel for each task that gives up a claim', () => {
    const { options } = deadlockAnswers([
      { workstreamId: alpha, yields: [{ kind: ClaimKind.Area, name: 'api' }] },
      { workstreamId: beta, yields: [{ kind: ClaimKind.Area, name: 'ui' }] },
    ]);
    expect(options.map((o) => o.label)).toEqual(['A Waits', 'B Waits', 'Cancel A', 'Cancel B']);
  });

  it('leaves out the yield of a task that has no claim to give up', () => {
    const { options } = deadlockAnswers([
      { workstreamId: alpha, yields: [] },
      { workstreamId: beta, yields: [{ kind: ClaimKind.Area, name: 'ui' }] },
    ]);
    const labels = options.map((o) => o.label);
    expect(labels).toEqual(['B Waits', 'Cancel A', 'Cancel B']);
  });

  it('letters three tasks, so every label stays short, distinct and within the contract', () => {
    const { options } = deadlockAnswers([
      { workstreamId: alpha, yields: [{ kind: ClaimKind.Area, name: 'ingest' }] },
      { workstreamId: beta, yields: [{ kind: ClaimKind.Area, name: 'sources' }] },
      { workstreamId: 'ws_gamma' as WorkstreamId, yields: [] },
    ]);
    for (const option of options) expect(InboxOption.safeParse(option).success).toBe(true);
    const labels = options.map((o) => o.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toEqual(['A Waits', 'B Waits', 'Cancel A', 'Cancel B', 'Cancel C']);
    // A line under a button names a task by its letter; the card names each task whole above its answers.
    expect(options[0]?.description).toContain('Task A');
  });
});
