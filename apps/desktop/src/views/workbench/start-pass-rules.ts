import {
  AreaRole,
  areaLabel,
  pageLabel,
  WHOLE_PROJECT_PAGE,
  BoardStatus,
  globsOverlap,
  PASS_PAGE_CAP_DEFAULT,
  PASS_PAGE_CAP_MAX,
  passHeldAreas,
  TaskStatus,
  WorkspaceMode,
  type AreaDef,
  type Effort,
  type GoalId,
  type PassOpenRequest,
  type PassStartPageDto,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { shortAgo } from '../factory/short-ago';

// Workbench spec §4.2: what the picker offers and what Start Pass sends. A row is a page area, or an
// open task that works on one; two ticked rows may not hold the same file.

/** An open Board task that can join a pass, named as the builder reads it. */
export interface JoinableTask {
  readonly taskId: TaskId;
  readonly title: string;
  /** The page areas it holds for its life in a pass. */
  readonly pages: readonly string[];
  /** It ran before (a run that ended, or a pass that let it go), so removing it keeps that history. */
  readonly ran?: true;
}

/** What is ticked: page areas to make a new task for, and open tasks to join. */
export interface PickTicks {
  readonly pages: readonly string[];
  readonly tasks: readonly JoinableTask[];
}

/** Board columns a task can join from: not started, not running and not shipped. */
const JOINS_FROM: ReadonlySet<BoardStatus> = new Set([BoardStatus.Backlog, BoardStatus.Ready]);

/** Whether a task names a page area, which a task in a pass must. */
export function namesAPage(
  task: { readonly areas: readonly string[] },
  areas: readonly AreaDef[],
): boolean {
  return task.areas.some((name) => areas.some((a) => a.name === name && a.role === AreaRole.Page));
}

/**
 * The open tasks that can join a pass: in Your folder, not running, not shipped, in no pass yet, and
 * naming a page area. Work a task keeps from an earlier pass comes back with it.
 */
export function joinableTasks(
  tasks: readonly TaskDto[],
  areas: readonly AreaDef[],
): JoinableTask[] {
  return tasks.flatMap((task) => {
    if (task.status !== TaskStatus.Open || !JOINS_FROM.has(task.boardStatus)) return [];
    if (task.workspaceMode !== WorkspaceMode.Shared || (task.passId ?? null) !== null) return [];
    if (!namesAPage(task, areas)) return [];
    return [
      {
        taskId: task.id,
        title: task.title,
        pages: passHeldAreas(areas, task),
        ...(task.workstreamId === null ? {} : { ran: true as const }),
      },
    ];
  });
}

/** A page area's label by its name, the name's own fallback when the project lacks the area. */
export function pageLabelIn(areas: readonly AreaDef[], name: string): string {
  const area = areas.find((a) => a.name === name) ?? { name };
  return name === WHOLE_PROJECT_PAGE.name ? areaLabel(name, areas) : pageLabel(area);
}

/** The first pair of globs, one of each area, that can match the same file; the catch-all shares none. */
function sharedGlobs(
  first: AreaDef | undefined,
  second: AreaDef | undefined,
): readonly [string, string] | null {
  if (!first || !second || first.catchAll === true || second.catchAll === true) return null;
  for (const a of first.globs) {
    const b = second.globs.find((glob) => globsOverlap(a, glob));
    if (b !== undefined) return [a, b];
  }
  return null;
}

/**
 * Why a row cannot be ticked beside what is, or null when it can: the pass is full, a ticked row or
 * the open pass (`inPass`, its pages) already holds one of its pages, or one of those can share a file
 * with one of them (named with both globs). Pass a ticked row the other ticks, so it is never blocked
 * by itself.
 */
export function blockedReason(
  row: { readonly pages: readonly string[] },
  ticks: PickTicks,
  areas: readonly AreaDef[],
  inPass: readonly string[] = [],
): string | null {
  if (inPass.length + ticks.pages.length + ticks.tasks.length >= PASS_PAGE_CAP_MAX)
    return `At most ${String(PASS_PAGE_CAP_MAX)} pages can be open at once`;
  const area = (name: string) => areas.find((a) => a.name === name);
  const labelOf = (name: string) => pageLabelIn(areas, name);
  const holders: { readonly pages: readonly string[]; readonly holds: (page: string) => string }[] =
    [
      ...inPass.map((page) => ({
        pages: [page],
        holds: () => `${labelOf(page)} is already open`,
      })),
      ...ticks.pages.map((page) => ({ pages: [page], holds: () => `${labelOf(page)} is ticked` })),
      ...ticks.tasks.map((task) => ({
        pages: task.pages,
        holds: (page: string) => `${task.title} works on ${labelOf(page)}`,
      })),
    ];
  for (const holder of holders) {
    for (const page of row.pages) {
      if (holder.pages.includes(page)) return holder.holds(page);
      for (const held of holder.pages) {
        const globs = sharedGlobs(area(held), area(page));
        if (globs)
          return `${labelOf(held)} can share a file with it: ${globs[0]} and ${globs[1]} both match one`;
      }
    }
  }
  return null;
}

function without<T>(list: readonly T[], drop: (item: T) => boolean): T[] {
  return list.filter((item) => !drop(item));
}

/** The picked rows with one row taken out, so a row is never blocked by itself. */
export function othersOf(ticks: PickTicks, row: { page?: string; taskId?: TaskId }): PickTicks {
  return {
    pages: without(ticks.pages, (page) => page === row.page),
    tasks: without(ticks.tasks, (task) => task.taskId === row.taskId),
  };
}

/** When a page's files last changed, in words. */
export const changedLine = (page: PassStartPageDto, now: number): string =>
  page.lastChangedAt === null ? 'no changes yet' : `changed ${shortAgo(page.lastChangedAt, now)}`;

/** How many pages a pass's name lists before "n more" stands for the rest. */
const NAMED_PAGES = 3;

/** "Settings", "Settings and People", "Settings, People and 2 more". */
export function passName(pages: readonly string[]): string {
  const listed =
    pages.length <= NAMED_PAGES
      ? pages
      : [...pages.slice(0, NAMED_PAGES - 1), `${String(pages.length - NAMED_PAGES + 1)} more`];
  const last = listed.at(-1) ?? '';
  const head = listed.slice(0, -1);
  return head.length === 0 ? last : `${head.join(', ')} and ${last}`;
}

/** The pass holds the default number of pages, or every ticked one when more are. */
export function pageCap(ticked: number): number {
  return Math.max(PASS_PAGE_CAP_DEFAULT, ticked);
}

/** The model and effort picked for the pass; null leaves each task its own Build cell's. */
export interface PassPick {
  readonly model: string | null;
  readonly effort: Effort | null;
}

/** Nothing picked: how the start page opens. */
export const NO_PICK: PassPick = { model: null, effort: null };

/** Start Pass's request: the ticked pages and tasks; each page waits for the builder's first message. */
export function openRequest(
  ticks: PickTicks,
  goalId: GoalId | null,
  areas: readonly AreaDef[],
  pick: PassPick = NO_PICK,
): PassOpenRequest {
  const labels = [
    ...ticks.pages.map((name) => pageLabelIn(areas, name)),
    ...ticks.tasks.map((task) => {
      const first = task.pages[0];
      return first === undefined ? task.title : pageLabelIn(areas, first);
    }),
  ];
  return {
    name: passName(labels),
    pages: [...ticks.pages],
    taskIds: ticks.tasks.map((task) => task.taskId),
    pageCap: pageCap(labels.length),
    ...(goalId === null ? {} : { goalId }),
    ...(pick.model === null ? {} : { model: pick.model }),
    ...(pick.effort === null ? {} : { effort: pick.effort }),
  };
}

/** What is ticked in words for beside Start Pass: "2 pages · 1 task"; empty when nothing is. */
export function tickedWords(ticks: PickTicks): string {
  const count = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? '' : 's'}`;
  return [
    ...(ticks.pages.length === 0 ? [] : [count(ticks.pages.length, 'page')]),
    ...(ticks.tasks.length === 0 ? [] : [count(ticks.tasks.length, 'task')]),
  ].join(' \u00b7 ');
}

/** Board columns that count as a goal's UI work finished: merged, or shipped and in review. */
const FINISHED: ReadonlySet<BoardStatus> = new Set([BoardStatus.Done, BoardStatus.InReview]);

/**
 * Whether a goal's UI work is done or nearly so (Workbench spec §4.2, Work on This): among its tasks
 * that name a page and are not cancelled, at most one is unfinished, and there is at least one.
 */
export function goalReadyForPass(tasks: readonly TaskDto[], areas: readonly AreaDef[]): boolean {
  const ui = tasks.filter(
    (task) => task.status !== TaskStatus.Cancelled && namesAPage(task, areas),
  );
  return ui.length > 0 && ui.filter((task) => !FINISHED.has(task.boardStatus)).length <= 1;
}
