import {
  ClaimKind,
  isWithin,
  partsOfArea,
  StepRole,
  WorkStage,
  type AreaDef,
  type PartPath,
  type ProjectDto,
  type TaskDto,
  type WorkstreamDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  activeClaims,
  getProject,
  getTask,
  listWorkstreamCommitPaths,
  type DbReader,
} from '@10db/db';
import { normalize } from 'node:path/posix';
import { z } from 'zod';
import { UNKNOWN_WORK, type Tagged, type Work } from './matching';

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
export const workOf = (
  db: DbReader,
  workstream: Pick<WorkstreamDto, 'id' | 'taskId' | 'steps' | 'stepIndex'>,
  role: StepRole | undefined = workstream.steps[workstream.stepIndex]?.role,
): Work => workOfTask(db, getTask(db, workstream.taskId), workstream.id, role);

/** The same of a task at a step it may not have reached; one that never ran has claimed and committed nothing. */
export function workOfTask(
  db: DbReader,
  task: Pick<TaskDto, 'projectId' | 'areas' | 'kinds' | 'title' | 'description'>,
  run: WorkstreamId | null,
  role: StepRole | undefined,
): Work {
  const claimed =
    run === null
      ? []
      : activeClaims(db, run)
          .filter((c) => c.kind === ClaimKind.Area)
          .map((c) => c.name);
  const areas = [...new Set([...task.areas, ...claimed])].sort();
  const committed = run === null ? [] : committedPlaces(db, run);
  const settled = role !== undefined && READS_COMMITS.has(role) && committed.length > 0;
  const areaPlaces = getProject(db, task.projectId)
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

/**
 * Work in one folder or file and nothing else known of it: no kind and no step. Its areas are all the project
 * has, since `foldersOf` gives an area's records the folders to compare; but the catch-all's files are the ones
 * no other area holds, so it is not among them where another does.
 */
export function workAt(project: Pick<ProjectDto, 'areas'>, path: PartPath): Work {
  const held = project.areas.some((area) => partsOfArea(area).some((part) => isWithin(path, part)));
  return {
    ...UNKNOWN_WORK,
    areas: project.areas.filter((a) => a.catchAll !== true || !held).map((a) => a.name),
    places: [path],
    settled: true,
  };
}

/**
 * A record with its area's folders as its own, for work known by its place and not by its areas. One that names
 * parts itself keeps them, since they are narrower than its area.
 */
export function foldersOf<T extends Tagged>(record: T, areas: readonly AreaDef[]): T {
  if (record.tags.parts.length > 0) return record;
  const area = record.area === null ? undefined : areas.find((a) => a.name === record.area);
  if (area === undefined) return record;
  return { ...record, tags: { ...record.tags, parts: partsOfArea(area) } };
}
