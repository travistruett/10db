import {
  AreaRole,
  InboxKind,
  InboxState,
  passHeldAreas,
  PassSignOff,
  SessionActivityData,
  TaskMessageAuthor,
  pageLabel,
  WorkstreamState,
  type AreaDef,
  type PassDto,
  type PassId,
  type PassPageDto,
  type PassTurnActivity,
  type PassSignOffWaitDto,
  type PassTurnDto,
  type PassViewDto,
  type TaskDto,
  type WorkstreamDto,
} from '@10db/contracts';
import {
  getInboxItem,
  getPass,
  getPassChecks,
  getPassPreview,
  getPassProgress,
  getPassPullRequest,
  getTask,
  getWorkstream,
  latestTurnActivity,
  listPassTasks,
  listPassTurns,
  listSharedChanges,
  listSignOffWaits,
  listTaskThreadRows,
  openHolds,
  taskConversationOf,
  isWholeProjectPass,
  passAreasOf,
  openPreviewMark,
  type DbReader,
} from '@10db/db';
import { copyWaitOf, type RunWaitOf } from './copy-wait';
import { signingOff } from './sign-off';

/** The name of the 10db.json setup action a pass's copy is running now; null while none runs. */
export type SetupActionOf = (passId: PassId) => string | null;

// Workbench spec §4.3, §4.5, §6.1: what the Workbench reads of a pass, built from its rows alone.

/** The page area a task works on: its first page, else the first area the pass holds for it. */
export function pageOf(areas: readonly AreaDef[], task: TaskDto): AreaDef | undefined {
  const named = (name: string | undefined) => areas.find((a) => a.name === name);
  const page = task.areas.find((name) => named(name)?.role === AreaRole.Page);
  return named(page ?? passHeldAreas(areas, task)[0]);
}

/**
 * What a working turn is doing now: its newest activity row's tool and target, and the files the turn
 * has written so far; null once the turn has ended, or before it reported anything.
 */
function activityOf(db: DbReader, turn: PassTurnDto): PassTurnActivity | null {
  if (turn.endedAt !== null) return null;
  const latest = latestTurnActivity(db, turn);
  // A row the daemon wrote, read from disk: parsed before it is trusted.
  const parsed = SessionActivityData.safeParse(latest?.data);
  if (latest === undefined || !parsed.success) return null;
  return {
    tool: parsed.data.tool?.name ?? null,
    target: parsed.data.tool?.target ?? null,
    filesTouched: parsed.data.turn?.filesTouched ?? [],
    at: latest.at,
  };
}

/** The failed turn's flag the run waits on, whose Retry Turn sends the last message again; else null. */
function failureOf(db: DbReader, run: WorkstreamDto | null): PassPageDto['failure'] {
  if (run?.nextAction.kind !== 'pass_review') return null;
  const item = getInboxItem(db, run.nextAction.inboxId);
  if (item.kind !== InboxKind.Flag || item.state !== InboxState.Open) return null;
  return { failureKind: run.failureKind, retryItemId: item.id };
}

/**
 * Where the page is in its sign-off, as its rows say: waiting on another page's hold, signing off while
 * its Ready item is closed by its Sign Off, or done once its run is.
 */
function signOffOf(
  db: DbReader,
  run: WorkstreamDto | null,
  wait: PassSignOffWaitDto | undefined,
): Pick<PassPageDto, 'signOff' | 'waitsFor'> {
  if (wait !== undefined)
    return {
      signOff: PassSignOff.Waiting,
      waitsFor: { taskId: wait.waitsForTaskId, title: getTask(db, wait.waitsForTaskId).title },
    };
  if (run !== null && signingOff(db, run.id))
    return { signOff: PassSignOff.SigningOff, waitsFor: null };
  return {
    signOff: run?.state === WorkstreamState.Done ? PassSignOff.Done : PassSignOff.None,
    waitsFor: null,
  };
}

function pageView(
  db: DbReader,
  pass: PassDto,
  areas: readonly AreaDef[],
  turns: readonly PassTurnDto[],
  waits: readonly PassSignOffWaitDto[],
  task: TaskDto,
): PassPageDto {
  const area = pageOf(areas, task);
  const areaName = area?.name ?? task.areas[0] ?? '';
  const run = task.workstreamId === null ? null : getWorkstream(db, task.workstreamId);
  const turn = turns.filter((t) => t.taskId === task.id).at(-1);
  // Any message starts the page's first turn, whoever sent it.
  const spokenTo = listTaskThreadRows(db, task.id).some(
    (m) => m.author === TaskMessageAuthor.Builder && m.createdAt >= pass.openedAt,
  );
  return {
    taskId: task.id,
    title: task.title,
    area: areaName,
    label: pageLabel(area ?? { name: areaName }),
    route: area?.route ?? null,
    workstreamId: run?.id ?? null,
    state: run?.state ?? null,
    nextActionKind: run?.nextAction.kind ?? null,
    spokenTo,
    conversationId: taskConversationOf(db, task.id)?.id ?? null,
    turn:
      turn === undefined
        ? null
        : {
            id: turn.id,
            seq: turn.seq,
            startedAt: turn.startedAt,
            endedAt: turn.endedAt,
            readyAt: turn.readyAt,
            activity: activityOf(db, turn),
          },
    pausedUntil: run?.state === WorkstreamState.PausedLimit ? run.pausedUntil : null,
    failure: failureOf(db, run),
    ...signOffOf(
      db,
      run,
      waits.find((w) => w.taskId === task.id),
    ),
    preview: previewOf(db, pass, task),
  };
}

/** The preview the page's turns broke and have not mended (spec §8.2); null when none. */
function previewOf(db: DbReader, pass: PassDto, task: TaskDto): PassPageDto['preview'] {
  const mark = openPreviewMark(db, pass.id, task.id);
  return mark === undefined
    ? null
    : { route: mark.route, overlay: mark.overlay, since: mark.brokenAt, turns: mark.turns };
}

/**
 * The pass, a page for each task in it now with its latest turn in this pass, the timing of every turn
 * of the pass, a task taken out of it included, what its close reads, and what holds its copy back in the
 * queue (`waitOf`, the scheduler's waits). `setupActionOf` names the 10db.json setup action its copy is
 * running now, which only the daemon that runs it knows. Reads only.
 */
export function passView(
  db: DbReader,
  passId: PassId,
  waitOf: RunWaitOf,
  setupActionOf: SetupActionOf = () => null,
): PassViewDto {
  const pass = getPass(db, passId);
  const areas = passAreasOf(db, passId);
  const turns = listPassTurns(db, passId);
  const waits = listSignOffWaits(db, passId);
  const progress = getPassProgress(db, passId);
  return {
    pass,
    pages: listPassTasks(db, passId).map((task) => pageView(db, pass, areas, turns, waits, task)),
    preview: getPassPreview(db, passId),
    copyWait: copyWaitOf(db, pass, waitOf),
    copySetupAction: setupActionOf(passId),
    turns: turns.map((t) => ({
      taskId: t.taskId,
      seq: t.seq,
      startedAt: t.startedAt,
      endedAt: t.endedAt,
      readyAt: t.readyAt,
      openedAt: t.openedAt,
      answeredAt: t.answeredAt,
    })),
    holds: openHolds(db, passId),
    sharedChanges: listSharedChanges(db, passId),
    signOffWaits: waits,
    pullRequest: getPassPullRequest(db, passId),
    checks: getPassChecks(db, passId),
    wholeProject: isWholeProjectPass(db, passId),
    closeStep: progress.closeStep,
    stackedOn: progress.stackedOn,
    notices: [...progress.notices],
  };
}
