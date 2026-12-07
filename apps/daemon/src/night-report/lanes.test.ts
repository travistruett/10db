import { mintId, WorkstreamState } from '@10db/contracts';
import type { NightReportRunRows } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { replayLanes } from './lanes';

const SINCE = new Date('2026-12-05T00:00:00.000Z');
const UNTIL = new Date('2026-12-05T01:00:00.000Z');

describe('replayLanes', () => {
  it("counts a minute with the Mac's lanes all busy as the Mac's, though the project is at its limit too", () => {
    const project = mintId('Project');
    const run = (state: WorkstreamState): NightReportRunRows => ({
      id: mintId('Workstream'),
      taskId: mintId('Task'),
      projectId: project,
      batchId: null,
      state,
      createdAt: SINCE.toISOString(),
      shippedAtLimit: false,
      transitions: [{ at: SINCE.toISOString(), from: null, to: state, reason: null }],
      waits: [],
      sessions: [],
      handoffCauses: [],
      gates: [],
      commitTimes: [],
      rejects: 0,
    });

    const figures = replayLanes(
      [run(WorkstreamState.Running), run(WorkstreamState.Queued)],
      [{ id: project, maxLanes: 1 }],
      1,
      { since: SINCE, until: UNTIL },
    ).get(project);

    expect(figures).toMatchObject({ machineLanesFull: 60, atProjectCap: 0 });
  });
});
