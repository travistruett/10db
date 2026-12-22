import { posix } from 'node:path';
import {
  ReviewerVerdict,
  UPDATE_FILES_SHOWN,
  UPDATE_TASKS_SHOWN,
  UpdateKind,
  WatchpointLoudness,
  type UpdateTask,
  type WatchpointUpdate,
} from '@10db/contracts';
import type { WatchedHit, WatchedReading, WatchedRun } from '@10db/db';
import { finishedWarnings, warnedAt } from '../watchpoints';

/** The watchpoint a run is listed under when its changes could not be read against any. */
const UNREAD_WATCHPOINT = {
  key: 'unread',
  label: "Changes 10db couldn't check",
  why: 'The change was too large or could not be read, so none of your watchpoints saw all of it.',
} as const;

type Task = Omit<UpdateTask, 'unread'>;

/** A row before the read marks say what in it is unread. */
export type WatchpointRow = Omit<WatchpointUpdate, 'unread' | 'tasks'> & {
  readonly tasks: readonly Task[];
};

interface Match {
  readonly watchpoint: WatchpointUpdate['watchpoint'];
  readonly run: WatchedRun;
  readonly task: Task;
}

const later = (a: string, b: string | null): string => (b !== null && b > a ? b : a);

/** What a fresh reviewer of a watchpoint set to Review said when it did not clear the change; null when it did. */
function doubtOf(review: WatchedHit['review']): string | null {
  if (review === null) return null;
  switch (review.verdict) {
    case ReviewerVerdict.Clean:
      return null;
    case ReviewerVerdict.Doubt:
    case ReviewerVerdict.OneWayDoor:
      return review.notes === null ? review.reason : `${review.reason}\n${review.notes}`;
    case ReviewerVerdict.Unavailable:
      return `No reviewer could check this: ${review.reason}`;
  }
}

/** The first reading of the run that lists a hit like this one, which is when it became news. */
function firstSeen(
  run: WatchedRun,
  current: WatchedReading,
  key: string,
  like: (hit: WatchedHit) => boolean = () => true,
): string {
  const listed = (hit: WatchedHit): boolean =>
    hit.key === key && hit.loudness !== WatchpointLoudness.Hold && like(hit);
  return run.readings.find((r) => r.hits.some(listed))?.at ?? current.at;
}

/**
 * What one run matched: each hit of its newest reading that was read at all, since a later skipped reading says nothing
 * about the change. A hit that holds a pull request is a decision and never news. A later reading of the same match is
 * not news either; a reviewer's warning on its files, or its fresh reviewer's doubt, is.
 */
function matchesOf(run: WatchedRun): Match[] {
  const newest = run.readings.at(-1);
  if (newest === undefined) return [];
  const about = { taskId: run.taskId, workstreamId: run.workstreamId, title: run.taskTitle };
  const matches: Match[] = [];
  const current = run.readings.findLast((r) => !r.unreadable);
  const warnings = finishedWarnings(run.steps);
  for (const hit of current?.hits ?? []) {
    if (current === undefined || hit.loudness === WatchpointLoudness.Hold) continue;
    const warned = hit.files.filter((f) => warnings.has(f.path)).map((f) => f.path);
    const doubt = doubtOf(hit.review);
    const concerns = [
      ...warned.map((path) => {
        const note = warnings.get(path) ?? '';
        // With one file listed under it, the note needs no name.
        return hit.files.length === 1 ? note : `${posix.basename(path)}: ${note}`;
      }),
      ...(doubt === null ? [] : [doubt]),
    ];
    let at = firstSeen(run, current, hit.key);
    if (warned.length > 0) at = later(at, warnedAt(run.steps, new Set(warned)));
    if (doubt !== null)
      at = later(
        at,
        firstSeen(run, current, hit.key, (h) => doubtOf(h.review) === doubt),
      );
    matches.push({
      watchpoint: { key: hit.key, label: hit.label, why: hit.why },
      run,
      task: {
        ...about,
        at,
        files: hit.files.slice(0, UPDATE_FILES_SHOWN).map((f) => ({ ...f })),
        fileCount: hit.files.length,
        concern: concerns.length === 0 ? null : concerns.join('\n'),
        cleared: hit.review?.verdict === ReviewerVerdict.Clean ? hit.review.reason : null,
      },
    });
  }
  if (newest.unreadable) {
    // Dated by the first reading that failed since the last that did not, so failing again is not news.
    const failed = run.readings[run.readings.findLastIndex((r) => !r.unreadable) + 1] ?? newest;
    matches.push({
      watchpoint: UNREAD_WATCHPOINT,
      run,
      task: { ...about, at: failed.at, files: [], fileCount: 0, concern: null, cleared: null },
    });
  }
  return matches;
}

const newestFirst = (a: { readonly at: string }, b: { readonly at: string }): number =>
  b.at.localeCompare(a.at);

/**
 * One row per watchpoint in each project, over the runs read since `since`: its tasks newest first, each by its newest
 * run that matched. A task a reviewer worried about is listed whatever its age, so a long row never drops it.
 */
export function watchpointRows(runs: readonly WatchedRun[], since: string): WatchpointRow[] {
  const groups = new Map<string, Map<string, Match>>();
  for (const match of runs.flatMap(matchesOf)) {
    if (match.task.at < since) continue;
    const key = `${UpdateKind.Watchpoint}:${match.run.projectId}:${match.watchpoint.key}`;
    const byTask = groups.get(key) ?? new Map<string, Match>();
    groups.set(key, byTask);
    const held = byTask.get(match.task.taskId);
    if (held === undefined || held.run.createdAt < match.run.createdAt)
      byTask.set(match.task.taskId, match);
  }
  return [...groups].flatMap(([key, byTask]): WatchpointRow[] => {
    const matches = [...byTask.values()].sort((a, b) => newestFirst(a.task, b.task));
    const [newest] = matches;
    if (newest === undefined) return [];
    const tasks = matches.map((m) => m.task);
    const listed = [
      ...tasks.filter((t) => t.concern !== null),
      ...tasks.filter((t) => t.concern === null),
    ]
      .slice(0, UPDATE_TASKS_SHOWN)
      .sort(newestFirst);
    return [
      {
        kind: UpdateKind.Watchpoint,
        key,
        at: newest.task.at,
        projectId: newest.run.projectId,
        watchpoint: newest.watchpoint,
        tasks: listed,
        taskCount: tasks.length,
      },
    ];
  });
}
