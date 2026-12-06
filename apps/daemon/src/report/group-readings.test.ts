import {
  WatchpointChange,
  WatchpointLoudness,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import type { ReportReadingRow } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { groupReadings } from './group-readings';

// The Report lists what could be risky and folds what only adds: a change no rule recognised must never fold.
const row = (over: Partial<ReportReadingRow>): ReportReadingRow => ({
  // The ids are branded strings; a fixture only needs them distinct.
  taskId: 'tsk_1' as TaskId,
  workstreamId: 'wst_1' as WorkstreamId,
  taskTitle: 'A task',
  projectId: 'prj_1' as ProjectId,
  at: '2026-12-06T10:00:00.000Z',
  key: 'migrations',
  label: 'Migrations',
  loudness: WatchpointLoudness.Ask,
  change: WatchpointChange.Additive,
  paths: ['a.sql'],
  ...over,
});

describe('groupReadings', () => {
  it('lists risky and unclassed readings and folds additive ones, per watchpoint, newest first', () => {
    const groups = groupReadings(
      [
        row({ at: '2026-12-06T08:00:00.000Z', change: WatchpointChange.Additive }),
        row({ at: '2026-12-06T09:00:00.000Z', change: WatchpointChange.Risky }),
        row({ at: '2026-12-06T07:00:00.000Z', change: undefined }),
        row({ key: 'contracts', label: 'Contracts', paths: ['1', '2', '3', '4'] }),
      ],
      () => 'proj',
    );
    const migrations = groups.find((g) => g.key === 'migrations');
    expect(migrations?.listed.map((r) => [r.at, r.change])).toEqual([
      ['2026-12-06T09:00:00.000Z', 'risky'],
      ['2026-12-06T07:00:00.000Z', 'unknown'],
    ]);
    expect(migrations?.additive).toHaveLength(1);
    const contracts = groups.find((g) => g.key === 'contracts');
    expect(contracts?.listed).toHaveLength(0);
    expect(contracts?.additive[0]).toMatchObject({ files: ['1', '2', '3'], fileCount: 4 });
  });
});
