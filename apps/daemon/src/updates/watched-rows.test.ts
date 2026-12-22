import {
  ReviewerVerdict,
  WatchpointLoudness,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import type { WatchedHit, WatchedRun } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { watchpointRows } from './watched-rows';

const SINCE = '2026-12-06T00:00:00.000Z';
const at = (hour: number): string => `2026-12-06T${String(hour).padStart(2, '0')}:00:00.000Z`;

const hit = (over: Partial<WatchedHit> = {}): WatchedHit => ({
  key: 'migrations',
  label: 'Migrations',
  why: 'They can not be undone.',
  loudness: WatchpointLoudness.Show,
  files: [{ path: 'a.sql', added: 1, removed: 0 }],
  review: null,
  ...over,
});

/** A run whose readings each hold the hits given, or could not be read when given null. */
const run = (
  task: string,
  readings: readonly (readonly [number, readonly WatchedHit[] | null])[],
  over: Partial<WatchedRun> = {},
): WatchedRun => ({
  // The ids are branded strings; a fixture only needs them distinct.
  projectId: 'prj_1' as ProjectId,
  taskId: task as TaskId,
  taskTitle: task,
  workstreamId: `ws_${task}` as WorkstreamId,
  createdAt: at(1),
  readings: readings.map(([hour, hits]) => ({
    at: at(hour),
    unreadable: hits === null,
    hits: hits ?? [],
  })),
  steps: [],
  ...over,
});

const doubted = (verdict: ReviewerVerdict, reason: string): WatchedHit =>
  hit({ loudness: WatchpointLoudness.Review, review: { verdict, reason, notes: null } });

/** A finished review step whose notes name files; only what the rule reads is filled in. */
const review = (hour: number, note: string): WorkstreamStep =>
  ({
    role: 'review',
    status: 'done',
    result: { at: at(hour), watchpointNotes: [{ path: 'a.sql', note }] },
  }) as unknown as WorkstreamStep;

describe('watchpointRows', () => {
  it('gives each watchpoint of a project one row, its tasks newest first, and never a change that holds a merge', () => {
    const rows = watchpointRows(
      [
        run('older', [[2, [hit()]]]),
        run('newer', [[4, [hit(), hit({ key: 'deps', label: 'Dependencies' })]]]),
        run('held', [[6, [hit({ loudness: WatchpointLoudness.Hold })]]]),
        run('elsewhere', [[3, [hit()]]], { projectId: 'prj_2' as ProjectId }),
      ],
      SINCE,
    );
    expect(rows.map((r) => [r.key, r.at, r.tasks.map((t) => t.taskId)])).toEqual([
      ['watchpoint:prj_1:migrations', at(4), ['newer', 'older']],
      ['watchpoint:prj_1:deps', at(4), ['newer']],
      ['watchpoint:prj_2:migrations', at(3), ['elsewhere']],
    ]);
  });

  it('dates a match by the first reading that saw it, so reading it again is not news', () => {
    const [row] = watchpointRows(
      [
        run('a', [
          [2, [hit()]],
          [9, [hit()]],
        ]),
      ],
      SINCE,
    );
    expect(row?.at).toBe(at(2));
  });

  it('is news again when a reviewer warns of the file, or doubts the change, and says why', () => {
    const warned = watchpointRows(
      [run('a', [[2, [hit()]]], { steps: [review(5, '⚠ Drops a column.')] })],
      SINCE,
    );
    expect(warned[0]).toMatchObject({ at: at(5), tasks: [{ concern: 'Drops a column.' }] });
    const passed = watchpointRows(
      [run('a', [[2, [hit()]]], { steps: [review(5, '✓ Only adds.')] })],
      SINCE,
    );
    expect(passed[0]).toMatchObject({ at: at(2), tasks: [{ concern: null }] });

    const doubt = doubted(ReviewerVerdict.Doubt, 'A caller is missing.');
    const reviewed = watchpointRows(
      [
        run('a', [
          [2, [hit({ loudness: WatchpointLoudness.Review })]],
          [4, [doubt]],
          [9, [doubt]],
        ]),
      ],
      SINCE,
    );
    expect(reviewed[0]).toMatchObject({ at: at(4), tasks: [{ concern: 'A caller is missing.' }] });
    const cleared = watchpointRows(
      [run('a', [[2, [doubted(ReviewerVerdict.Clean, 'Only adds.')]]])],
      SINCE,
    );
    expect(cleared[0]).toMatchObject({ tasks: [{ concern: null, cleared: 'Only adds.' }] });
  });

  it('keeps a match later readings could not check, and says so once', () => {
    const rows = watchpointRows(
      [
        run('a', [
          [2, [hit()]],
          [5, null],
          [9, null],
        ]),
      ],
      SINCE,
    );
    expect(rows.map((r) => [r.key, r.at])).toEqual([
      ['watchpoint:prj_1:migrations', at(2)],
      ['watchpoint:prj_1:unread', at(5)],
    ]);
  });

  it('lists a task once, by its newest run, and drops what is older than the window', () => {
    const again = run('a', [[7, [hit({ files: [{ path: 'b.sql', added: 2, removed: 1 }] })]]], {
      workstreamId: 'ws_again' as WorkstreamId,
      createdAt: at(6),
    });
    const [row] = watchpointRows([again, run('a', [[8, [hit()]]])], at(3));
    expect(row?.tasks.map((t) => [t.workstreamId, t.files[0]?.path])).toEqual([
      ['ws_again', 'b.sql'],
    ]);
    expect(watchpointRows([run('a', [[2, [hit()]]])], at(3))).toEqual([]);
  });

  it('never drops a task a reviewer worried about from a long row', () => {
    const many = Array.from({ length: 14 }, (_, i) => run(`t${String(i)}`, [[i + 3, [hit()]]]));
    const worried = run('worried', [[2, [doubted(ReviewerVerdict.OneWayDoor, 'No way back.')]]]);
    const [row] = watchpointRows([worried, ...many], SINCE);
    expect(row).toMatchObject({ taskCount: 15 });
    expect(row?.tasks).toHaveLength(12);
    expect(row?.tasks.at(-1)?.taskId).toBe('worried');
  });
});
