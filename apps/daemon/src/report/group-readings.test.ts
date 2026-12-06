import {
  WatchpointChange,
  WatchpointLoudness,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import type { ReportEvidenceRow, ReportHit } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { groupReadings, UNREAD_KEY } from './group-readings';

const WINDOW = { since: '2026-12-06T00:00:00.000Z', until: '2026-12-07T00:00:00.000Z' };

const hit = (over: Partial<ReportHit> = {}): ReportHit => ({
  key: 'migrations',
  label: 'Migrations',
  loudness: WatchpointLoudness.Ask,
  change: WatchpointChange.Additive,
  paths: ['a.sql'],
  ...over,
});

const row = (over: Partial<ReportEvidenceRow> = {}): ReportEvidenceRow => ({
  // The ids are branded strings; a fixture only needs them distinct.
  taskId: 'tsk_1' as TaskId,
  workstreamId: 'wst_1' as WorkstreamId,
  taskTitle: 'A task',
  projectId: 'prj_1' as ProjectId,
  runCreatedAt: '2026-12-06T01:00:00.000Z',
  at: '2026-12-06T10:00:00.000Z',
  unreadable: false,
  hits: [hit()],
  ...over,
});

const group = (rows: ReportEvidenceRow[], key = 'migrations') =>
  groupReadings(rows, WINDOW, () => 'proj').find((g) => g.key === key);

// The Report lists what could be risky and folds what only adds: a change no rule recognised must never fold, and a
// later reading that could not be read must never hide an earlier risky one.
describe('groupReadings', () => {
  it('lists risky and unclassed hits, folds additive ones, newest first', () => {
    const migrations = group([
      row({
        workstreamId: 'w1' as WorkstreamId,
        taskId: 't1' as TaskId,
        at: '2026-12-06T08:00:00.000Z',
      }),
      row({
        workstreamId: 'w2' as WorkstreamId,
        taskId: 't2' as TaskId,
        at: '2026-12-06T09:00:00.000Z',
        hits: [hit({ change: WatchpointChange.Risky })],
      }),
      row({
        workstreamId: 'w3' as WorkstreamId,
        taskId: 't3' as TaskId,
        at: '2026-12-06T07:00:00.000Z',
        hits: [hit({ change: undefined, paths: ['1', '2', '3', '4'] })],
      }),
    ]);
    expect(migrations?.listed.map((r) => [r.at, r.change])).toEqual([
      ['2026-12-06T09:00:00.000Z', 'risky'],
      ['2026-12-06T07:00:00.000Z', 'unknown'],
    ]);
    expect(migrations?.additive).toHaveLength(1);
    expect(migrations?.listed[1]).toMatchObject({ files: ['1', '2', '3'], fileCount: 4 });
  });

  it('keeps an earlier risky reading when a later one could not be read, and says so', () => {
    const rows = [
      row({ at: '2026-12-06T08:00:00.000Z', hits: [hit({ change: WatchpointChange.Risky })] }),
      row({ at: '2026-12-06T09:00:00.000Z', unreadable: true, hits: [] }),
    ];
    expect(group(rows)?.listed.map((r) => r.change)).toEqual(['risky']);
    expect(group(rows, UNREAD_KEY)?.listed).toHaveLength(1);
  });

  it('shows a task once, by its newest run, unless an older run was risky, and only runs read in the window', () => {
    const older = row({
      workstreamId: 'w1' as WorkstreamId,
      runCreatedAt: '2026-12-06T01:00:00.000Z',
      hits: [hit({ change: WatchpointChange.Risky })],
    });
    const newer = row({
      workstreamId: 'w2' as WorkstreamId,
      runCreatedAt: '2026-12-06T02:00:00.000Z',
      hits: [hit({ change: WatchpointChange.Additive })],
    });
    const stale = row({
      taskId: 't9' as TaskId,
      workstreamId: 'w9' as WorkstreamId,
      at: '2026-12-05T10:00:00.000Z',
    });
    const migrations = group([older, newer, stale]);
    // The older run's risky reading is not hidden by a newer run's additive one.
    expect(migrations?.listed.map((r) => r.workstreamId)).toEqual(['w1']);
    expect(migrations?.additive.map((r) => r.workstreamId)).toEqual(['w2']);
    const twoAdditive = group([{ ...older, hits: [hit()] }, newer]);
    expect(twoAdditive?.additive.map((r) => r.workstreamId)).toEqual(['w2']);
  });
});
