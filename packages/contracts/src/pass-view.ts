import { z } from 'zod';
import { Title } from './entities';
import { TaskId } from './ids';
import { PASS_PAGE_CAP_MAX, PassFileChange, PassTurnDto } from './passes';
import { ShapeModelOption } from './shape-view';
import { TASK_MESSAGE_MAX_CHARS } from './task-thread';
import { ToolCallHunk } from './tool-call-view';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §4.2, §4.3: what the
// Workbench reads before a pass opens, the pages it adds to one, and a page's turns.

const Timestamp = z.iso.datetime();

/** A task the builder sees by its title. */
const NamedTask = z.object({ taskId: TaskId, title: z.string() });

/** What the project lacks that Start Pass says above its button; none blocks the pass. */
export const PassLackKind = {
  /** The gate needs Docker and the project has it off. */
  DockerOff: 'docker_off',
  /** No app address is set, so Open Page has nowhere to go. */
  NoAppUrl: 'no_app_url',
  /** No changed-files check is set, so a page's turns run unchecked (spec §8.1). */
  NoChangedCheck: 'no_changed_check',
} as const;
export type PassLackKind = (typeof PassLackKind)[keyof typeof PassLackKind];

/** One page area as the picker lists it. */
export const PassStartPageDto = z.object({
  area: z.string().min(1),
  /** What the page is called (`pageLabel`). */
  label: z.string(),
  route: z.string().nullable(),
  /** With no route: why, in words the picker shows. */
  noRouteReason: z.string().optional(),
  /** When a file under the area last changed; null when none is in the repository yet. */
  lastChangedAt: Timestamp.nullable(),
  /** The task that holds the page now; a page taken by a pass waits for it. */
  heldBy: NamedTask.nullable(),
});
export type PassStartPageDto = z.infer<typeof PassStartPageDto>;

export const PassLackDto = z.object({
  kind: z.enum(PassLackKind),
});
export type PassLackDto = z.infer<typeof PassLackDto>;

/** `GET /projects/:projectId/pass-start`: the picker's pages and what Start Pass says. */
export const PassStartDto = z.object({
  pages: z.array(PassStartPageDto),
  lacks: z.array(PassLackDto),
  /** The models the project's account offers, any of which the pass may be started on. */
  offered: z.array(ShapeModelOption),
  /** Why a pass cannot open now: the project has no page area, or a pass is already open. */
  refusal: z.object({ code: z.string(), message: z.string() }).nullable(),
});
export type PassStartDto = z.infer<typeof PassStartDto>;

/** `POST /passes/:passId/pages`: Add Page. New tasks for `pages`, and open tasks joining. */
export const PassJoinRequest = z
  .object({
    pages: z.array(z.string().min(1)).max(PASS_PAGE_CAP_MAX),
    taskIds: z.array(TaskId).max(PASS_PAGE_CAP_MAX),
    firstMessage: z.string().min(1).max(TASK_MESSAGE_MAX_CHARS).nullable(),
  })
  .refine((join) => join.pages.length + join.taskIds.length > 0, {
    error: 'Add at least one page or task',
  });
export type PassJoinRequest = z.infer<typeof PassJoinRequest>;

/** `PATCH /passes/:passId`. */
export const PassRename = z.object({ name: Title });
export type PassRename = z.infer<typeof PassRename>;

/**
 * `POST /passes/:passId/open-in-editor`: with a file, that file of the copy (a path relative to it), at
 * `line` where the editor can go there; with none, the whole copy.
 */
export const PassOpenInEditorRequest = z.object({
  path: z.string().min(1).max(1024).optional(),
  line: z.int().positive().optional(),
});
export type PassOpenInEditorRequest = z.infer<typeof PassOpenInEditorRequest>;

/** `GET /goals/:goalId/pass-pages`: the page areas a goal's tasks committed in, and those tasks. */
export const GoalPassPagesDto = z.object({
  pages: z.array(z.string()),
  fromTasks: z.array(TaskId),
});
export type GoalPassPagesDto = z.infer<typeof GoalPassPagesDto>;

/** `GET /tasks/:taskId/turns`: a turn with the files it changed against the previous kept commit. */
export const PassTurnWithFilesDto = PassTurnDto.extend({ files: z.array(PassFileChange) });
export type PassTurnWithFilesDto = z.infer<typeof PassTurnWithFilesDto>;

/** `GET /tasks/:taskId/turns/:turnId/diff?path=`: what one turn changed in one file, as hunks. */
export const PassTurnFileDiffDto = z.object({
  hunks: z.array(ToolCallHunk),
  /** The diff was cut, or a hunk left lines out. */
  truncated: z.boolean(),
});
export type PassTurnFileDiffDto = z.infer<typeof PassTurnFileDiffDto>;
