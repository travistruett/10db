import { ClaimKind, partsOfArea, StepRole, WorkStage, type WorkstreamDto } from '@10db/contracts';
import {
  activeClaims,
  getProject,
  getTask,
  listWorkstreamCommitPaths,
  type DbReader,
} from '@10db/db';
import { normalize } from 'node:path/posix';
import { z } from 'zod';
import type { Work } from './matching';

/** The stages each role's step is in: checking a plan is part of planning, and is a review. */
const STAGES_OF_ROLE: Record<StepRole, readonly WorkStage[]> = {
  [StepRole.Plan]: [WorkStage.Planning],
  [StepRole.PlanReview]: [WorkStage.Planning, WorkStage.Reviewing],
  [StepRole.Implement]: [WorkStage.Building],
  [StepRole.Review]: [WorkStage.Reviewing],
  [StepRole.Qa]: [WorkStage.Reviewing],
};

/** The roles that read what is already committed, so its files are all the places there are. */
const READS_COMMITS: ReadonlySet<StepRole> = new Set([StepRole.Review, StepRole.Qa]);

const CommitPaths = z.array(z.string());

/**
 * Every file or folder the workstream's commits were asked to take. A commit keeps each path as the session
 * wrote it, such as `./apps/web` or `apps/web/`, so they are put in the one form parts have.
 */
function committedPlaces(db: DbReader, id: WorkstreamDto['id']): string[] {
  const paths = listWorkstreamCommitPaths(db, id, 0).flatMap(
    (commit) => CommitPaths.safeParse(commit.paths).data ?? [],
  );
  return [...new Set(paths.map((path) => normalize(path).replace(/\/$/, '')))];
}

/**
 * What is known of a workstream's work, for the knowledge that applies to it: its task's areas plus any
 * area it has claimed since, the places those and its commits name, the task's kinds and words, and the
 * stage of the step it is on (`role`, the current step's when absent).
 */
export function workOf(
  db: DbReader,
  workstream: Pick<WorkstreamDto, 'id' | 'taskId' | 'projectId' | 'steps' | 'stepIndex'>,
  role: StepRole | undefined = workstream.steps[workstream.stepIndex]?.role,
): Work {
  const task = getTask(db, workstream.taskId);
  const claimed = activeClaims(db, workstream.id)
    .filter((c) => c.kind === ClaimKind.Area)
    .map((c) => c.name);
  const areas = [...new Set([...task.areas, ...claimed])].sort();
  const committed = committedPlaces(db, workstream.id);
  const settled = role !== undefined && READS_COMMITS.has(role) && committed.length > 0;
  const areaPlaces = getProject(db, workstream.projectId)
    .areas.filter((a) => areas.includes(a.name))
    .flatMap(partsOfArea);
  return {
    areas,
    places: settled ? committed : [...new Set([...areaPlaces, ...committed])],
    settled,
    kinds: task.kinds.map((k) => k.key),
    stages: role === undefined ? [] : STAGES_OF_ROLE[role],
    text: `${task.title} ${task.description}`,
  };
}
