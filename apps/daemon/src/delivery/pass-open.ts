import {
  ACTIVE_STATES,
  AreaRole,
  ClaimKind,
  ConflictError,
  InvalidError,
  mintId,
  PASS_PAGE_CAP_DEFAULT,
  PASS_PAGE_CAP_MAX,
  PassPageCap,
  pageLabel,
  passHeldAreas,
  passPagesProblem,
  slugOf,
  StepRole,
  TaskStatus,
  type BatchDto,
  type BatchId,
  type ChatId,
  type Effort,
  type GoalId,
  type Notice,
  type AreaDef,
  PassCopyState,
  type PassDto,
  type PassId,
  type ProjectDto,
  type ProjectId,
  type StepPlanDto,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import {
  acquireClaims,
  copyHazardNames,
  findOpenPass,
  getAccountRow,
  getChat,
  getGoal,
  getPassChoice,
  getProject,
  getTask,
  getWorkstreamRow,
  insertBuilderMessage,
  insertPass,
  insertPassPageTask,
  insertWholeProjectTask,
  linkChatToTask,
  listPassTasks,
  storeHandedTo,
  markTasksMadeByPass,
  passHoldingTask,
  setWorkstreamNotice,
  type DbReader,
  type WriteContext,
  passAreasOf,
} from '@10db/db';
import { refreshProjectFile } from '../project-file';
import { offeredModels, withPassChoice } from '../routing';
import { insertPlannedWorkstream, planTaskWith, readStepPlanInputs } from '../team';
import type { DeliveryContext } from './context';
import { copyIdOf } from '@10db/db';
import { jobKey, JobQueue } from './jobs';
import type { PassCopyRuns } from './pass-copy';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';
import { stackOn, stackTarget } from './pass-stack';

// Workbench spec §5.1: opening a pass. No route reaches this yet; the route that opens a pass ships
// with the pass's turns, so no pass can be opened whose tasks could not run.

export interface PassOpenInput {
  readonly projectId: ProjectId;
  readonly name: string;
  readonly taskIds: readonly TaskId[];
  /** How many pages it holds, 4 when absent, 6 at most (W11). */
  readonly pageCap?: number;
  /** Page areas each made a task "<Page>: UI work" in the open's own write. */
  readonly pages?: readonly string[];
  /** The goal those new tasks join; null or absent for none. */
  readonly goalId?: GoalId | null;
  /** The model its build sessions run on; null or absent runs each task's Build cell. */
  readonly model?: string | null;
  /** The effort they run at; null or absent leaves each task's own. */
  readonly effort?: Effort | null;
  /**
   * A pass of one, made from a chat's Do It: its one page is the whole project, with `title` and `brief`
   * for its task, and the chat linked to it in the open's own write. It replaces `taskIds` and `pages`.
   */
  readonly wholeProject?: {
    readonly title: string;
    readonly brief: string;
    readonly chatId: ChatId;
    readonly acceptanceCriteria?: readonly string[];
  };
  /**
   * Each page's first turn starts from a message, written with the pass: `firstMessage`, else the task's
   * description. A page the open made a task for from a page name has none, so it waits for the builder's
   * first word. Absent, nothing is sent.
   */
  readonly send?: { readonly firstMessage: string | undefined };
}

/** What a put-back of a task's saved work did: the files it wrote, and those it left and named. */
export interface PutBackResult {
  readonly applied: readonly string[];
  readonly left: readonly string[];
}

/** What a run holds when its saved work goes back into a folder it shares: only the files its claims own. */
export interface PutBackHolding {
  readonly project: Pick<ProjectDto, 'areas' | 'hazards'>;
  readonly claims: readonly { readonly kind: ClaimKind; readonly name: string }[];
}

/** Puts a task's saved work back into the folder (spec §5.4); it never imports this module. */
export type PutBackKeptWork = (input: {
  readonly repo: string;
  readonly taskId: TaskId;
  readonly holding?: PutBackHolding;
}) => Promise<PutBackResult>;

export interface PassOpenDeps {
  /** How long the page claims are leased before the scheduler renews them. */
  readonly leaseMs: number;
  /** Called for each task with saved work, once it joins a pass's copy. */
  readonly putBack: PutBackKeptWork;
}

/** What opening a pass needs besides what joining one does: the runner of the pass's copy. */
export interface PassOpenWithCopyDeps extends PassOpenDeps {
  /** Runs the pass's copy once the pass is written. */
  readonly copies: Pick<PassCopyRuns, 'start'>;
}

/** A task whose page another task held when the pass opened: it waits for it. */
export interface PassPageWait {
  readonly taskId: TaskId;
  readonly area: string;
  readonly heldBy: TaskId;
}

export interface PassOpened {
  readonly pass: PassDto;
  readonly batch: BatchDto;
  readonly waiting: readonly PassPageWait[];
}

/** `10db/<slug>-<6 hex>`: the pass's name and the last six hex digits of its id. */
export function passBranchName(name: string, id: PassId): string {
  return `10db/${slugOf(name, 'pass')}-${id.slice(-6)}`;
}

/** What a task that waits for a page shows: the area, by its label when it is a page, and the holder. */
function pageWaitNotice(area: string, shown: string, holder: TaskDto): Notice {
  return {
    key: `claim-wait:${ClaimKind.Area}:${area}`,
    tone: 'info',
    line: `Waiting for area ${shown}: task "${holder.title}" holds it`,
    body: `This page is claimed by "${holder.title}". It joins the pass as soon as that task lets it go.`,
  };
}

/**
 * What a task in a pass runs: the implement step of its Build cell alone (D21), on the model and effort
 * the builder picked for the pass. A pass is attended work and is reviewed once, at its pull request, so
 * no plan, review or QA step runs per turn, and the step records no plan first.
 */
export function passPlan(db: DbReader, task: TaskDto, passId: PassId): StepPlanDto {
  const inputs = readStepPlanInputs(db, getProject(db, task.projectId));
  const picked = getPassChoice(db, passId);
  const plan = planTaskWith(withPassChoice(getTask(db, task.id), picked, inputs.profiles), inputs);
  const at = plan.steps.findIndex((step) => step.role === StepRole.Implement);
  const step = plan.steps[at];
  if (step === undefined)
    throw new InvalidError(`The steps of "${task.title}" have no implement step`);
  if (plan.overBudget.includes(at))
    throw new InvalidError(
      `The implement step of "${task.title}" (need ${String(step.need)} intelligence) has no profile within the budget ceiling: ${step.reason}. Raise the ceiling or lower the need, or raise Spending Limit per Task in Settings › Harness.`,
    );
  // One page's implement step, whatever the task's rigor: no rigor plans this run.
  const build = { ...step };
  delete build.plansFirst;
  return { rigor: null, steps: [build], overBudget: [] };
}

/** Throws what refuses these tasks a pass in the project, read from the database; writes nothing. */
function refuseOpen(
  db: DbReader,
  project: ProjectDto,
  tasks: readonly TaskDto[],
  pageCap: number,
  newPages: readonly NewPageTask[],
  wholeProject: boolean,
) {
  if (!wholeProject && !project.areas.some((a) => a.role === AreaRole.Page))
    throw new ConflictError(
      `${project.name} has no page area; mark the areas that are pages in Settings › Areas and hazards first`,
    );
  const count = wholeProject ? 1 : tasks.length + newPages.length;
  if (count === 0) throw new InvalidError('A pass needs at least one task');
  if (count > pageCap)
    throw new InvalidError(
      `A pass holds ${String(pageCap)} pages; ${String(count)} tasks and pages were named`,
    );
  for (const task of tasks) refusePassTask(db, project, task);
  const pages = wholeProject ? null : passPagesProblem(project.areas, [...tasks, ...newPages]);
  if (pages !== null) throw new InvalidError(pages);
  const open = findOpenPass(db, project.id);
  if (open)
    throw new ConflictError(
      `Pass "${open.name}" is still ${open.state.toLowerCase()} in ${project.name}`,
    );
}

/** Throws when the project's account does not offer the model picked for a pass. */
function refuseModel(db: DbReader, project: ProjectDto, model: string): void {
  const { profiles } = readStepPlanInputs(db, project);
  if (offeredModels(profiles).some((o) => o.model === model)) return;
  const { label } = getAccountRow(db, project.accountId);
  throw new InvalidError(`${model} is not offered by ${label}`);
}

/**
 * What the database alone refuses an open of a pass, thrown before anything is queued or waited for, and what
 * the open then works with. A request that would be refused whatever the folder does is never answered as waiting.
 */
export function checkPassOpen(
  db: DbReader,
  input: PassOpenInput,
): {
  readonly project: ProjectDto;
  readonly pageCap: number;
  readonly tasks: TaskDto[];
  readonly newPages: NewPageTask[];
} {
  const project = getProject(db, input.projectId);
  const cap = PassPageCap.safeParse(input.pageCap ?? PASS_PAGE_CAP_DEFAULT);
  if (!cap.success)
    throw new InvalidError(`A pass holds from 1 to ${String(PASS_PAGE_CAP_MAX)} pages`);
  const pageCap = cap.data;
  const whole = input.wholeProject;
  if (whole !== undefined) {
    if (input.taskIds.length > 0 || (input.pages?.length ?? 0) > 0)
      throw new InvalidError('A pass of one holds the whole project; it takes no other pages');
    if (getChat(db, whole.chatId).projectId !== project.id)
      throw new InvalidError('That chat belongs to another project');
  }
  if (input.model != null) refuseModel(db, project, input.model);
  const tasks = input.taskIds.map((id) => getTask(db, id));
  const newPages = newPageTasks(db, project, input.pages ?? [], input.goalId ?? null);
  refuseOpen(db, project, tasks, pageCap, newPages, whole !== undefined);
  return { project, pageCap, tasks, newPages };
}

/**
 * Opens a pass in its own copy (spec §4.1). One write in the project's delivery queue, with no git that
 * writes and nothing read of Your folder: the pass and its batch (CUTTING, at the copy's folder under the
 * worktree root), the project's teardown command pinned at the start, each task's run on the implement
 * step alone, and each task's pages claimed through `acquireClaims` scoped to the batch, as a worktree
 * batch's lanes claim. A page another task holds makes that task wait with the holder named. What the
 * database already refuses is refused before anything is queued; a start that slips in is refused by the
 * write. It resolves once the pass is written: the copy is cut, installed, started and filled with the
 * saved work of joining tasks by `deps.copies`, outside the queue, and the pages take messages once the
 * pass's copy is `ready`.
 */
export async function openPass(
  ctx: DeliveryContext,
  input: PassOpenInput,
  deps: PassOpenWithCopyDeps,
): Promise<PassOpened> {
  const db = ctx.state.db;
  const { project, pageCap, tasks, newPages } = checkPassOpen(db, input);
  const whole = input.wholeProject;
  const id = mintId('Pass');
  const batchId = mintId('Batch');
  const branch = passBranchName(input.name, id);
  return new Promise<PassOpened>((resolve, reject) => {
    ctx.jobs.run(jobKey({ projectId: project.id, worktreePath: null }, JobQueue.Cut), async () => {
      try {
        // What held at the call may not hold now: a start, a batch or a pass slipped in.
        refuseOpen(
          db,
          getProject(db, input.projectId),
          input.taskIds.map((taskId) => getTask(db, taskId)),
          pageCap,
          newPages,
          whole !== undefined,
        );
        resolve(await open());
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      deps.copies.start(id);
    });
  });

  async function open(): Promise<PassOpened> {
    // Refs only, as last fetched: the cut fetches the base and moves the start to what it finds.
    const { target, start } = await stackTarget(ctx, project.id).catch(() => ({
      target: null,
      start: null,
    }));
    if (start === null)
      throw new ConflictError(
        `${project.name} has no ${project.baseBranch} branch to start a pass from`,
      );
    const worktreePath = worktreePathFor(madeWorktreeRoot(ctx.worktreeRoot), project, branch);
    // The teardown pinned here is the committed one, even one merged since the last sweep.
    await refreshProjectFile(ctx, project.id);
    const { copyTeardownCommand } = getProject(db, project.id);
    const written = ctx.state.write((w) => {
      const made = whole
        ? [
            insertWholeProjectTask(w, project.id, {
              title: whole.title,
              brief: whole.brief,
              ...(whole.acceptanceCriteria === undefined
                ? {}
                : { acceptanceCriteria: whole.acceptanceCriteria }),
            }),
          ]
        : writePageTasks(w, project, newPages);
      const pageTasks = [...tasks, ...made];
      const inserted = insertPass(w, {
        id,
        projectId: project.id,
        name: input.name,
        pageCap,
        model: input.model ?? null,
        effort: input.effort ?? null,
        returnBranch: project.baseBranch,
        startSha: start,
        copyId: copyIdOf(batchId),
        copyState: PassCopyState.Making,
        teardownCommand: copyTeardownCommand,
        teardownSha: copyTeardownCommand === null ? null : start,
        branch,
        baseBranch: project.baseBranch,
        // Read from origin by the cut, which has the repository's pinned push URL to hand.
        repo: null,
        taskIds: pageTasks.map((t) => t.id),
        batchId,
        worktreePath,
      });
      markTasksMadeByPass(
        w,
        id,
        made.map((t) => t.id),
      );
      if (whole) {
        const [task] = made;
        if (task === undefined) throw new InvalidError('A pass of one has no task');
        linkChatToTask(w, whole.chatId, { taskId: task.id, passId: id });
        storeHandedTo(
          w,
          whole.chatId,
          { kind: 'handed_to', taskId: task.id, title: whole.title, place: 'here' },
          false,
        );
      }
      stackOn(w, id, target);
      const leaseExpiresAt = new Date(ctx.clock.now().getTime() + deps.leaseMs).toISOString();
      const waiting = startPassTasks(w, project, id, inserted.batch.id, pageTasks, leaseExpiresAt);
      if (input.send) sendFirstMessages(w, id, input.send.firstMessage);
      return { ...inserted, waiting };
    });
    ctx.logger.info(
      { projectId: project.id, passId: id, branch, startSha: start, worktreePath },
      'pass opened',
    );
    return {
      pass: written.pass,
      batch: written.batch,
      waiting: written.waiting,
    };
  }
}

/** Writes the message each page of the pass starts from (`PassOpenInput.send`), in the caller's write. */
function sendFirstMessages(
  w: WriteContext,
  passId: PassId,
  firstMessage: string | undefined,
): void {
  for (const task of listPassTasks(w.tx, passId)) {
    const body = firstMessage ?? task.description;
    if (body.trim() !== '') insertBuilderMessage(w, task.id, { body, files: [] });
  }
}

/** A page the open makes a task for: its title and its one page area, and the goal it joins. */
export interface NewPageTask {
  readonly title: string;
  readonly areas: readonly [string];
  readonly goalId: GoalId | null;
}

/** "Settings: UI work", from the page's label: the title of the task a pass makes for a page (spec §4.2). */
function pageTaskTitle(area: AreaDef): string {
  return `${pageLabel(area)}: UI work`;
}

/** Whether the task still has the name a pass gives the page task it makes: nobody has named it. */
export function hasPageTaskTitle(project: ProjectDto, task: TaskDto): boolean {
  return project.areas.some(
    (area) => task.areas.includes(area.name) && task.title === pageTaskTitle(area),
  );
}

/**
 * The tasks a pass makes for `pages`, read and refused before anything is queued: each must be a page
 * area of the project, and the goal, when named, one of the project's.
 */
export function newPageTasks(
  db: DbReader,
  project: ProjectDto,
  pages: readonly string[],
  goalId: GoalId | null,
): NewPageTask[] {
  if (goalId !== null && getGoal(db, goalId).projectId !== project.id)
    throw new InvalidError(`The goal belongs to another project than ${project.name}`);
  return pages.map((page) => {
    const area = project.areas.find((a) => a.name === page && a.role === AreaRole.Page);
    if (!area) throw new InvalidError(`${page} is not a page area of ${project.name}`);
    return { title: pageTaskTitle(area), areas: [page], goalId };
  });
}

/** Writes the new pages' tasks in the caller's write, so a refusal after it leaves none of them. */
export function writePageTasks(
  w: WriteContext,
  project: ProjectDto,
  pages: readonly NewPageTask[],
): TaskDto[] {
  return pages.map((page) =>
    insertPassPageTask(w, project.id, {
      title: page.title,
      area: page.areas[0],
      goalId: page.goalId,
    }),
  );
}

/** Throws what refuses an open task a place in a pass of the project, read from the database. */
export function refusePassTask(db: DbReader, project: ProjectDto, task: TaskDto): void {
  if (task.projectId !== project.id)
    throw new InvalidError(`Task ${task.title} belongs to another project`);
  if (task.status !== TaskStatus.Open)
    throw new ConflictError(`Task ${task.title} is ${task.status}`);
  if (task.boardColumnId !== null)
    throw new ConflictError(`Task ${task.title} is parked; move it to Backlog or Ready first`);
  const holding = passHoldingTask(db, task);
  if (holding) throw new ConflictError(`Task ${task.title} is already in pass "${holding.name}"`);
  const latest = task.workstreamId ? getWorkstreamRow(db, task.workstreamId) : null;
  if (latest && ACTIVE_STATES.includes(latest.state))
    throw new ConflictError(`Task ${task.title} is running; it can join a pass once it stops`);
}

/**
 * Gives each task of the pass its run in the pass's batch, on the implement step alone, and claims its
 * pages through `acquireClaims`, as the scheduler claims them, in the caller's write. A page another
 * task holds makes that task wait with the holder named; the waits are returned.
 */
export function startPassTasks(
  w: WriteContext,
  project: ProjectDto,
  passId: PassId,
  batchId: BatchId,
  tasks: readonly TaskDto[],
  leaseExpiresAt: string,
): PassPageWait[] {
  const waiting: PassPageWait[] = [];
  const areas = passAreasOf(w.tx, passId);
  for (const task of tasks) {
    const ws = insertPlannedWorkstream(w, task.id, passPlan(w.tx, task, passId), batchId);
    const claimed = acquireClaims(w, {
      projectId: project.id,
      workstreamId: ws.id,
      requests: passHeldAreas(areas, task).map((name) => ({
        kind: ClaimKind.Area,
        name,
      })),
      copyHazards: copyHazardNames(project),
      leaseExpiresAt,
    });
    if (claimed.ok) continue;
    const holder = getTask(w.tx, getWorkstreamRow(w.tx, claimed.conflict.heldBy).taskId);
    waiting.push({ taskId: task.id, area: claimed.conflict.name, heldBy: holder.id });
    const held = project.areas.find((a) => a.name === claimed.conflict.name);
    const shown = held?.role === AreaRole.Page ? pageLabel(held) : claimed.conflict.name;
    setWorkstreamNotice(w, ws.id, pageWaitNotice(claimed.conflict.name, shown, holder));
  }
  return waiting;
}
