import type { ProjectId, TaskId, WorkstreamId } from '@10db/contracts';
import { projectGateVerdicts, type DbReader, type ProjectGateVerdict } from '@10db/db';
import { infraLineOf, infraSignature, TIMEOUT_LINE } from '../delivery';

interface InfraLine {
  readonly id: string;
  readonly label: string;
}

/** How far back another run's crash counts as the same crash. */
export const INFRA_MEMORY_MS = 60 * 60 * 1000;
/** A gate that ran past its limit records this exit code. */
const TIMEOUT_EXIT = 124;

/** The other runs of a project that hit one infrastructure line within the memory window. */
export interface InfraPeers {
  /** Runs with any failed gate in the window on the line: one is enough to hold a second crash. */
  readonly seen: readonly WorkstreamId[];
  /**
   * Runs whose newest gate verdict in the window is on the line. A run that crashed and then failed for
   * its own reasons on the rerun is not one: its failure is real, and its card must stay.
   */
  readonly latest: readonly WorkstreamId[];
}

/**
 * The other runs of `projectId` (those whose task is not in `ownTaskIds`) whose gate failed on `line`
 * within the hour before `now`.
 */
export function infraPeers(
  db: DbReader,
  input: {
    readonly projectId: ProjectId;
    readonly ownTaskIds: readonly TaskId[];
    readonly command: string;
    readonly line: InfraLine;
    readonly now: Date;
  },
): InfraPeers {
  const since = new Date(input.now.getTime() - INFRA_MEMORY_MS).toISOString();
  const wanted = infraSignature(input.line, input.command);
  const mine = new Set(input.ownTaskIds);
  const onLine = (v: ProjectGateVerdict): boolean => {
    if (v.exitCode === null || v.exitCode === 0) return false;
    if (input.line.id === TIMEOUT_LINE.id) {
      return v.exitCode === TIMEOUT_EXIT && v.command === input.command;
    }
    const found = infraLineOf(v.summary);
    return found !== null && infraSignature(found, input.command) === wanted;
  };
  // Oldest first, so the last verdict of each run wins.
  const newest = new Map<WorkstreamId, ProjectGateVerdict>();
  const seen = new Set<WorkstreamId>();
  for (const v of projectGateVerdicts(db, input.projectId, { since })) {
    if (mine.has(v.taskId)) continue;
    newest.set(v.workstreamId, v);
    if (onLine(v)) seen.add(v.workstreamId);
  }
  return {
    seen: [...seen],
    latest: [...newest].filter(([, v]) => onLine(v)).map(([id]) => id),
  };
}
