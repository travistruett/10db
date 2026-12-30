import { z } from 'zod';
import { TaskDto } from './entities';
import type { ProjectId } from './ids';
import { EffectiveRigorSource, Rigor } from './rigor';
import { BoardStatus, TaskStatus, WorkspaceMode } from './states';

/**
 * What the project's task list sends for a task. The list is read often and holds the open tasks, the
 * newest finished ones and what a `ListReach` names, so a row carries what the Board, Factory and the other lists show of a task, leaves out the
 * rest (the description, the criteria with a count in their place, the rigor's reasons, who sized it), and
 * cuts a task that is done and merged to what finding it, ordering it and linking its run need. The task's
 * own read (`GET /tasks/:taskId`) has all of it, and is what a drawer shows.
 */
const Core = TaskDto.pick({
  id: true,
  title: true,
  shortTitle: true,
  why: true,
  boardOrder: true,
  updatedAt: true,
  goalId: true,
  landingGroupId: true,
  passId: true,
  external: true,
}).extend({
  /** Left out when empty. */
  dependsOn: TaskDto.shape.dependsOn.optional(),
  /** Left out when the task has no run. */
  workstreamId: TaskDto.shape.workstreamId.unwrap().optional(),
  doneByPr: TaskDto.shape.doneByPr,
});

/** A task done and merged: its status and column follow from that, so it names neither. */
const SettledRow = Core.extend({
  settled: z.literal(true),
  why: TaskDto.shape.why.optional(),
});

const LiveRow = Core.extend({
  settled: z.literal(false).optional(),
  criteriaCount: z.number(),
  criteriaOwed: TaskDto.shape.criteriaOwed,
  linearUnlinked: TaskDto.shape.linearUnlinked,
  attachmentCount: TaskDto.shape.attachmentCount,
  prerequisiteDepth: TaskDto.shape.prerequisiteDepth,
  autoStartHold: TaskDto.shape.autoStartHold,
  maybeDoneBy: TaskDto.shape.maybeDoneBy,
  blocked: TaskDto.shape.blocked,
  unmetDependencies: TaskDto.shape.unmetDependencies,
  ...TaskDto.pick({
    status: true,
    boardStatus: true,
    areas: true,
    rigor: true,
    effectiveRigor: true,
    kinds: true,
    landing: true,
    workspaceMode: true,
    placementReason: true,
    boardColumnId: true,
    keptWork: true,
  }).shape,
});

export const TaskRowDto = z.union([SettledRow, LiveRow]);
export type TaskRowDto = z.infer<typeof TaskRowDto>;

/** The row the project's task list sends for a task. */
export function toTaskRow(task: TaskDto): TaskRowDto {
  const core = {
    id: task.id,
    title: task.title,
    ...(task.shortTitle === undefined ? {} : { shortTitle: task.shortTitle }),
    boardOrder: task.boardOrder,
    updatedAt: task.updatedAt,
    ...(task.why === '' ? {} : { why: task.why }),
    ...(task.dependsOn.length > 0 ? { dependsOn: task.dependsOn } : {}),
    ...(task.workstreamId === null ? {} : { workstreamId: task.workstreamId }),
    ...(task.goalId == null ? {} : { goalId: task.goalId }),
    ...(task.landingGroupId == null ? {} : { landingGroupId: task.landingGroupId }),
    ...(task.passId == null ? {} : { passId: task.passId }),
    ...(task.external == null ? {} : { external: task.external }),
    ...(task.doneByPr === undefined ? {} : { doneByPr: task.doneByPr }),
  };
  if (task.status === TaskStatus.Done && task.boardStatus === BoardStatus.Done)
    return { ...core, settled: true };
  return {
    ...core,
    why: task.why,
    criteriaCount: task.acceptanceCriteria.length,
    status: task.status,
    boardStatus: task.boardStatus,
    areas: task.areas,
    rigor: task.rigor,
    effectiveRigor: task.effectiveRigor,
    kinds: task.kinds,
    landing: task.landing,
    workspaceMode: task.workspaceMode,
    placementReason: task.placementReason,
    boardColumnId: task.boardColumnId,
    ...(task.keptWork === undefined ? {} : { keptWork: task.keptWork }),
    ...(task.criteriaOwed === true ? { criteriaOwed: true as const } : {}),
    ...(task.linearUnlinked === true ? { linearUnlinked: true as const } : {}),
    ...(task.attachmentCount === undefined ? {} : { attachmentCount: task.attachmentCount }),
    ...(task.prerequisiteDepth === undefined ? {} : { prerequisiteDepth: task.prerequisiteDepth }),
    ...(task.autoStartHold === undefined ? {} : { autoStartHold: task.autoStartHold }),
    ...(task.maybeDoneBy === undefined ? {} : { maybeDoneBy: task.maybeDoneBy }),
    ...(task.blocked === undefined ? {} : { blocked: task.blocked }),
    ...(task.unmetDependencies === undefined ? {} : { unmetDependencies: task.unmetDependencies }),
  };
}

/**
 * The task a row stands for, as the rest of the app reads a task. What a row leaves out reads as empty
 * (`description`, `acceptanceCriteria`, `criterionMarks`, the rigor's reasons) or as its default (who sized it, and a settled
 * task's kinds, rigor and placement); the task's own read has the true values.
 */
export function fromTaskRow(projectId: ProjectId, row: TaskRowDto): TaskDto {
  const shared = {
    id: row.id,
    projectId,
    title: row.title,
    ...(row.shortTitle === undefined ? {} : { shortTitle: row.shortTitle }),
    why: row.why ?? '',
    description: '',
    acceptanceCriteria: [],
    criterionMarks: [],
    boardOrder: row.boardOrder,
    updatedAt: row.updatedAt,
    createdAt: row.updatedAt,
    dependsOn: row.dependsOn ?? [],
    workstreamId: row.workstreamId ?? null,
    goalId: row.goalId ?? null,
    landingGroupId: row.landingGroupId ?? null,
    passId: row.passId ?? null,
    external: row.external ?? null,
    ...(row.doneByPr === undefined ? {} : { doneByPr: row.doneByPr }),
    rigorSource: null,
    effectiveRigorSource: EffectiveRigorSource.Default,
    effectiveRigorReason: null,
    kindsOff: [],
    sizedByRules: true,
    effortPin: null,
    builderChecks: false,
    modelSetting: null,
  };
  if (row.settled === true)
    return {
      ...shared,
      status: TaskStatus.Done,
      boardStatus: BoardStatus.Done,
      areas: [],
      rigor: null,
      effectiveRigor: Rigor.Standard,
      kinds: [],
      landing: { kind: 'base' },
      workspaceMode: WorkspaceMode.Shared,
      placementReason: null,
      boardColumnId: null,
    };
  return {
    ...shared,
    criteriaCount: row.criteriaCount,
    status: row.status,
    boardStatus: row.boardStatus,
    areas: row.areas,
    rigor: row.rigor,
    effectiveRigor: row.effectiveRigor,
    kinds: row.kinds,
    landing: row.landing,
    workspaceMode: row.workspaceMode,
    placementReason: row.placementReason,
    boardColumnId: row.boardColumnId,
    ...(row.keptWork === undefined ? {} : { keptWork: row.keptWork }),
    ...(row.criteriaOwed === true ? { criteriaOwed: true as const } : {}),
    ...(row.linearUnlinked === true ? { linearUnlinked: true as const } : {}),
    ...(row.attachmentCount === undefined ? {} : { attachmentCount: row.attachmentCount }),
    ...(row.prerequisiteDepth === undefined ? {} : { prerequisiteDepth: row.prerequisiteDepth }),
    ...(row.autoStartHold === undefined ? {} : { autoStartHold: row.autoStartHold }),
    ...(row.maybeDoneBy === undefined ? {} : { maybeDoneBy: row.maybeDoneBy }),
    ...(row.blocked === undefined ? {} : { blocked: row.blocked }),
    ...(row.unmetDependencies === undefined ? {} : { unmetDependencies: row.unmetDependencies }),
  };
}
