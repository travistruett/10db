import {
  WatchpointChange,
  type ProjectId,
  type ReportReading,
  type ReportWatchpointGroup,
} from '@10db/contracts';
import type { ReportReadingRow } from '@10db/db';

/** The matched paths one reading line names; the count says how many matched in all. */
const FILES_SHOWN = 3;

/**
 * Groups readings per watchpoint. A risky or unknown reading (one no rule table classed counts as unknown) is
 * listed; an additive one is folded into the group's `additive` lines, which the Report counts and shows one line
 * each. Groups and readings are newest first, so the Report opens on what just landed.
 */
export function groupReadings(
  rows: readonly ReportReadingRow[],
  projectName: (id: ProjectId) => string,
): ReportWatchpointGroup[] {
  const groups = new Map<string, ReportWatchpointGroup>();
  for (const row of [...rows].sort((a, b) => b.at.localeCompare(a.at))) {
    const change = row.change ?? WatchpointChange.Unknown;
    const reading: ReportReading = {
      taskId: row.taskId,
      workstreamId: row.workstreamId,
      taskTitle: row.taskTitle,
      projectId: row.projectId,
      project: projectName(row.projectId),
      at: row.at,
      change,
      files: row.paths.slice(0, FILES_SHOWN),
      fileCount: row.paths.length,
    };
    let group = groups.get(row.key);
    if (group === undefined) {
      group = {
        key: row.key,
        label: row.label,
        loudness: row.loudness,
        listed: [],
        additive: [],
      };
      groups.set(row.key, group);
    }
    (change === WatchpointChange.Additive ? group.additive : group.listed).push(reading);
  }
  return [...groups.values()];
}
