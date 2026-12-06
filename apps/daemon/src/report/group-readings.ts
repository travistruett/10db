import {
  WatchpointChange,
  WatchpointLoudness,
  type ProjectId,
  type ReportReading,
  type ReportWatchpointGroup,
} from '@10db/contracts';
import type { ReportEvidenceRow } from '@10db/db';

/** The matched paths one reading line names; the count says how many matched in all. */
const FILES_SHOWN = 3;

/** The group that holds a run whose newest reading could not be read. */
export const UNREAD_KEY = 'unread';

interface Window {
  readonly since: string;
  readonly until: string;
}

/**
 * Which readings the Report shows. A task counts once, by its newest run. A run's current reading is its newest one
 * that was read at all (as the landing hold reads it: a later skipped or unreadable reading never hides an earlier
 * one), and when its newest reading is such a one the run also shows an unknown "couldn't read the changes" line. A
 * run counts when its newest reading was taken in the window.
 */
function currentReadings(
  rows: readonly ReportEvidenceRow[],
  window: Window,
): ReportEvidenceRow[][] {
  const runs = new Map<string, ReportEvidenceRow[]>();
  for (const row of rows) runs.set(row.workstreamId, [...(runs.get(row.workstreamId) ?? []), row]);
  const newestRunOfTask = new Map<string, ReportEvidenceRow[]>();
  for (const run of runs.values()) {
    const first = run[0];
    if (first === undefined) continue;
    const kept = newestRunOfTask.get(first.taskId)?.[0];
    if (kept === undefined || first.runCreatedAt > kept.runCreatedAt)
      newestRunOfTask.set(first.taskId, run);
  }
  return [...newestRunOfTask.values()].filter((run) => {
    const newest = run[run.length - 1];
    return newest !== undefined && newest.at >= window.since && newest.at < window.until;
  });
}

/**
 * Groups readings per watchpoint. A risky or unknown reading (one no rule table classed counts as unknown) is
 * listed; an additive one is folded into the group's `additive` lines, which the Report counts and shows one line
 * each. Groups and readings are newest first, so the Report opens on what just landed.
 */
export function groupReadings(
  rows: readonly ReportEvidenceRow[],
  window: Window,
  projectName: (id: ProjectId) => string,
): ReportWatchpointGroup[] {
  const groups = new Map<string, ReportWatchpointGroup>();
  const add = (
    row: ReportEvidenceRow,
    at: string,
    group: { key: string; label: string; loudness: WatchpointLoudness },
    change: WatchpointChange,
    paths: readonly string[],
  ): void => {
    const reading: ReportReading = {
      taskId: row.taskId,
      workstreamId: row.workstreamId,
      taskTitle: row.taskTitle,
      projectId: row.projectId,
      project: projectName(row.projectId),
      at,
      change,
      files: paths.slice(0, FILES_SHOWN),
      fileCount: paths.length,
    };
    let target = groups.get(group.key);
    if (target === undefined) {
      target = { ...group, listed: [], additive: [] };
      groups.set(group.key, target);
    }
    (change === WatchpointChange.Additive ? target.additive : target.listed).push(reading);
  };
  for (const run of currentReadings(rows, window)) {
    const newest = run[run.length - 1];
    if (newest === undefined) continue;
    const readable = [...run].reverse().find((r) => !r.unreadable);
    for (const hit of readable?.hits ?? [])
      add(
        readable ?? newest,
        readable?.at ?? newest.at,
        { key: hit.key, label: hit.label, loudness: hit.loudness },
        hit.change ?? WatchpointChange.Unknown,
        hit.paths,
      );
    if (newest.unreadable)
      add(
        newest,
        newest.at,
        { key: UNREAD_KEY, label: "Couldn't read the changes", loudness: WatchpointLoudness.Show },
        WatchpointChange.Unknown,
        [],
      );
  }
  for (const group of groups.values()) {
    group.listed.sort((a, b) => b.at.localeCompare(a.at));
    group.additive.sort((a, b) => b.at.localeCompare(a.at));
  }
  return [...groups.values()].sort((a, b) =>
    (b.listed[0]?.at ?? b.additive[0]?.at ?? '').localeCompare(
      a.listed[0]?.at ?? a.additive[0]?.at ?? '',
    ),
  );
}
