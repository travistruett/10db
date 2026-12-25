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
    for (const option of options) expect(InboxOption.safeParse(option).success).toBe(true);
    expect(options.map((o) => o.label)).toEqual(['A Waits', 'B Waits', 'Cancel A', 'Cancel B']);
    // A line under a button names a task by its letter; the card names each task whole above its answers.
    expect(options[0]?.description).toContain('Task A');
  });

  it('leaves out the yield of a task that has no claim to give up', () => {
    const { options } = deadlockAnswers([
      { workstreamId: alpha, yields: [] },
      { workstreamId: beta, yields: [{ kind: ClaimKind.Area, name: 'ui' }] },
    ]);
    const labels = options.map((o) => o.label);
    expect(labels).toEqual(['B Waits', 'Cancel A', 'Cancel B']);
  });
});
