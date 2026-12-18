import {
  AccountPauseReason,
  EventType,
  ConflictError,
  isMetered,
  ACTIVE_STATES,
  type AccountDto,
  type AccountId,
  type InboxItemId,
  type ProjectDto,
  type ProjectId,
  type ProjectPatch,
  projectHarness,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getAccount,
  getAccountRow,
  getProject,
  listAccounts,
  listActiveProjects,
  listRunningTasksWithChosenModel,
  listWorkstreams,
  patchProject,
  setMoveBack,
  type DbReader,
  type TaskWithChosenModel,
  type WriteContext,
} from '@10db/db';
import type { StateStore } from '../events';
import type { InboxService } from '../inbox';
import { accountCanRun } from '../routing';
import { routingInputs } from '../team';
import {
  accountFoldKey,
  CHOSEN_MODEL_CARD,
  MOVE_BACK_CARD,
  MOVED_CARD,
  USAGE_HIGH_CARD,
} from './cards';
import type { MoveBack } from './move-back';
import { usageLimitEnd, type AccountPauses } from './pauses';
import { unready } from './readiness';

export const MoveCause = {
  Builder: 'builder',
  UsageLimit: 'usage_limit',
  /** 10db returns a project to the account it left for its usage limit, once that limit has reset. */
  MoveBack: 'move_back',
} as const;
export type MoveCause = (typeof MoveCause)[keyof typeof MoveCause];

/**
 * Why a project moves: the builder chose to, its account reached its usage limit, or 10db moves it
 * back by itself after that limit.
 */
export type MoveWhy =
  | { readonly cause: typeof MoveCause.Builder }
  | { readonly cause: typeof MoveCause.MoveBack }
  | {
      readonly cause: typeof MoveCause.UsageLimit;
      readonly resetsAt: Date | null;
      /** Whether running lanes on the old account are asked to hand off. */
      readonly handOff: boolean;
      /**
       * The move answers a usage-limit card, which is stale once no limit is in force. A card raised
       * below the limit (a threshold card) isn't, so it leaves this unset.
       */
      readonly answersLimitCard?: boolean;
    };

export interface AccountMoves {
  /**
   * Moves the project, with `patch`'s other fields in the same write. Work in flight follows at each
   * lane's next session. A move off an account at its usage limit, or because of it, is remembered
   * for the move back; only a move caused by the limit (`MoveCause.UsageLimit`) is moved back by
   * itself, the builder's own is asked about. `answering` is the card whose answer this is, which the inbox closes itself.
   */
  move(
    projectId: ProjectId,
    to: AccountId,
    why: MoveWhy,
    opts?: {
      readonly patch?: ProjectPatch;
      readonly answering?: InboxItemId;
      /** Runs in the move's own write, after the patch, so what it writes stands or falls with the move. */
      readonly inWrite?: (ctx: WriteContext) => void;
    },
  ): ProjectDto;
  /** The builder keeps the project where it is: the move back is forgotten. */
  stay(projectId: ProjectId): void;
}

/** Projects on the account with work in flight: a workstream that is not done, failed or cancelled. */
export function projectsWithWork(db: DbReader, accountId: AccountId): ProjectDto[] {
  const busy = new Set(listWorkstreams(db, { states: [...ACTIVE_STATES] }).map((w) => w.projectId));
  return listActiveProjects(db).filter((p) => p.accountId === accountId && busy.has(p.id));
}

/** The accounts a project could move to now: not archived, not its own, not paused, and one a harness runs for the project. */
export function moveTargets(
  db: DbReader,
  project: ProjectDto,
  isPaused: (id: AccountId) => boolean,
): AccountDto[] {
  return listAccounts(db).filter(
    (a) => projectHarness(project, a) !== null && a.id !== project.accountId && !isPaused(a.id),
  );
}

/**
 * The fallback 10db may move a project to without asking: set, not its own account, not archived,
 * not paused, ready to run, and capped when metered, because only the cap bounds unattended spend.
 */
export function usableFallback(
  db: DbReader,
  project: ProjectDto,
  isPaused: (id: AccountId) => boolean,
): AccountDto | null {
  if (project.fallbackAccountId === null || project.fallbackAccountId === project.accountId)
    return null;
  const fallback = getAccountRow(db, project.fallbackAccountId);
  if (fallback.archived || isPaused(fallback.id) || unready(fallback) !== null) return null;
  if (projectHarness(project, fallback) === null) return null;
  if (isMetered(fallback.kind) && fallback.monthlyCapUsd === null) return null;
  return getAccount(db, fallback.id);
}

/**
 * The project's tasks in flight whose chosen model `fallback` cannot run. A task that names a model is never
 * moved onto another, so a move there would hold those tasks; the builder is asked first. A task that has not
 * started holds nothing: its start refuses on an account that cannot run its model.
 */
export function fallbackCannotRun(
  db: DbReader,
  project: ProjectDto,
  fallback: AccountDto,
): TaskWithChosenModel[] {
  const harness = projectHarness(project, fallback);
  if (harness === null) return [];
  const { profiles, accountModels = [] } = routingInputs(db, { accountId: fallback.id, harness });
  return listRunningTasksWithChosenModel(db, project.id).filter(
    (t) => !accountCanRun({ kind: 'model', model: t.model }, profiles, accountModels),
  );
}

export function createAccountMoves(opts: {
  readonly state: StateStore;
  readonly inbox: InboxService;
  readonly pauses: Pick<AccountPauses, 'pausedFor'>;
  readonly moveBack: Pick<MoveBack, 'arm'>;
  /** Asks the project's lanes running on the account to hand off (the runner's handOff). */
  handOff(projectId: ProjectId, accountId: AccountId, reason: string): void;
  /** A project moved: the scheduler looks again, and re-queues work only the old account held. */
  onMoved(projectId: ProjectId): void;
}): AccountMoves {
  const db = opts.state.db;

  /** A move makes the project's cards that offered one moot. */
  function withdrawMoot(
    project: ProjectDto,
    from: AccountId,
    to: AccountId,
    why: MoveWhy,
    answering: InboxItemId | undefined,
  ): void {
    const keys = [
      accountFoldKey(from, AccountPauseReason.UsageLimit),
      accountFoldKey(from, USAGE_HIGH_CARD),
      accountFoldKey(from, CHOSEN_MODEL_CARD),
      ...(project.movedFromAccountId === null
        ? []
        : [accountFoldKey(project.movedFromAccountId, MOVE_BACK_CARD)]),
      // The card that told the builder 10db moved the project away is moot once it is back.
      ...(why.cause === MoveCause.MoveBack ? [accountFoldKey(to, MOVED_CARD)] : []),
    ];
    for (const key of keys) {
      const open = findOpenByFoldKey(db, project.id, key);
      if (open && open.id !== answering) opts.inbox.withdraw(open.id);
    }
  }

  return {
    move(
      projectId,
      to,
      why,
      {
        patch = {},
        answering,
        inWrite,
      }: {
        patch?: ProjectPatch;
        answering?: InboxItemId;
        inWrite?: (ctx: WriteContext) => void;
      } = {},
    ) {
      const project = getProject(db, projectId);
      const from = project.accountId;
      // A limit card answered once no pause holds the account is stale: asking lifts an expired pause,
      // which also closes the card, and nothing may move for a pause that is over. A cap or refusal
      // pause that outlasts the limit still holds the account, so the card still applies.
      if (
        answering !== undefined &&
        why.cause === MoveCause.UsageLimit &&
        why.answersLimitCard === true &&
        opts.pauses.pausedFor(from) === null
      )
        throw new ConflictError('The account is no longer paused, so this card no longer applies');
      if (to === from)
        return opts.state.write((ctx) => {
          const patched = patchProject(ctx, projectId, { ...patch, accountId: to });
          inWrite?.(ctx);
          return patched;
        });
      const paused = opts.pauses.pausedFor(from);
      const limitEnds = usageLimitEnd(paused);
      // A move back is the end of a temporary move, never the start of another.
      const forLimit =
        why.cause !== MoveCause.MoveBack &&
        (why.cause === MoveCause.UsageLimit || limitEnds !== null);
      // Null when nobody reported when the limit resets: the move back waits its default pause.
      const backAt = limitEnds ?? (why.cause === MoveCause.UsageLimit ? why.resetsAt : null);
      const moved = opts.state.write((ctx) => {
        patchProject(ctx, projectId, { ...patch, accountId: to });
        inWrite?.(ctx);
        if (why.cause === MoveCause.MoveBack)
          ctx.emit({
            type: EventType.ProjectChanged,
            entityType: 'project',
            entityId: projectId,
            data: { movedBack: { fromAccountId: from, toAccountId: to } },
          });
        // Leaving for a limit is temporary: remember where from, and when that limit resets. Only a
        // move the limit caused is moved back by itself; one the builder made by hand is asked about.
        return forLimit
          ? setMoveBack(ctx, projectId, {
              accountId: from,
              at: backAt?.toISOString() ?? null,
              automatic: why.cause === MoveCause.UsageLimit,
            })
          : getProject(ctx.tx, projectId);
      });
      withdrawMoot(project, from, to, why, answering);
      if (why.cause === MoveCause.UsageLimit && why.handOff)
        opts.handOff(projectId, from, `moving to ${getAccountRow(db, to).label}`);
      if (forLimit) opts.moveBack.arm(projectId);
      opts.onMoved(projectId);
      return moved;
    },
    stay(projectId) {
      opts.state.write((ctx) => setMoveBack(ctx, projectId, null));
    },
  };
}
