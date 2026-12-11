import {
  CriterionPhase,
  CriterionVerifier,
  decidesInSession,
  Delivery,
  EventType,
  JUDGE_TIMEOUT_MS,
  JudgeDecision,
  JudgeOutcome,
  NO_JUDGE_WHY,
  NOT_CLASSIFIED_YET,
  UNREAD_DURING_RUN_WHY,
  RigorSource,
  TaskId,
  TaskKindSource,
  TaskStatus,
  type CriterionMark,
  type JudgeCallId,
  type KindDto,
  type TaskDto,
  type TaskKind,
} from '@10db/contracts';
import {
  applyTaskSizing,
  clearSizingOwed,
  criterionMarksFingerprint,
  criterionMarksOf,
  getAccountRow,
  getGoal,
  getJudgeConfig,
  getProject,
  getTask,
  isSetupTask,
  listKinds,
  listOwedTasks,
  listTasksNeedingMarks,
  listUnsizedTasks,
  placementRuleMoves,
  readTaskSizing,
  recordJudgeOutcome,
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
  setCriterionMarks,
  type DbReader,
  type Placement,
  type TaskSizingState,
  type WriteContext,
} from '@10db/db';
import type { Clock } from '../clock';
import type { EventBus, StateStore } from '../events';
import type { Judge } from '../judge';
import type { Logger } from '../log';
import { placementAfterEdit } from '../placement';
import { sizingFingerprint } from './fingerprint';
import {
  criteriaFingerprint,
  criteriaRequest,
  marksFromAnswer,
  type CriteriaCapabilities,
  type CriteriaClassifier,
  type CriteriaTask,
} from './judge-criteria';
import {
  picturesNeedKey,
  picturesRequest,
  readPicturesNeed,
  routedPagesLine,
  sweepPicturesNeeds,
  type RoutedPageText,
} from './judge-pictures';
import {
  kindRequest,
  kindsRequest,
  readKind,
  readKinds,
  readRigor,
  rigorRequest,
  sizingState,
  type Asked,
  type JudgedKind,
} from './judge-sizing';
import { sizeByRules } from './rules';

/** At most this many judge calls are in flight at once, across all tasks; the rest wait their turn, oldest first. */
const MAX_CALLS_AT_ONCE = 4;
/** The start-up sweep asks the judge only about tasks made this recently; older ones get the rules. */
const SWEEP_JUDGES_WITHIN_MS = 24 * 60 * 60 * 1000;

export interface SizingDeps {
  readonly state: StateStore;
  readonly bus: EventBus;
  readonly judge: Judge;
  readonly clock: Clock;
  readonly log: Logger;
  /** What refuses a change of where the task works while its join into a batch is pending; null when none. */
  readonly joiningProblem: (taskId: TaskId) => string | null;
  /** Marks each acceptance criterion with who checks it and when; built by the daemon from `acceptance/`. */
  readonly classifyCriteria: CriteriaClassifier;
  /** The page areas the task names whose route a picture can load; built by the daemon from `pictures/`. */
  readonly routedPages: (taskId: TaskId) => readonly RoutedPageText[];
}

export interface SizingService {
  /**
   * Resolves when the sizing in flight for these tasks has ended, or after `timeoutMs` on the injected
   * clock, whichever is first. Never rejects. A start from the Board, the API or the builder's MCP
   * awaits this before it reads anything.
   */
  settled(taskIds: readonly TaskId[], timeoutMs?: number): Promise<void>;
  /**
   * Sizes every open task no sizing has fingerprinted, by rules, and asks the judge about those made in the
   * last 24 hours, and again about each of those the judge still owed an answer for when the daemon last
   * stopped. Run once when the daemon starts, for tasks made while it was down.
   */
  sweep(): void;
  /** Asks the judge again about the task's criteria still "not classified yet". Never throws. */
  askAgain(taskId: TaskId): void;
  /** Stops listening for task events and cuts the calls in flight short. */
  stop(): void;
}

/** What the judge said of a task's kinds. */
interface KindsJudged {
  /** The calls that answered, whatever they said. */
  readonly answered: readonly JudgeCallId[];
  /** By kind key; a kind no answer was sure enough about is left out. */
  readonly read: ReadonlyMap<string, JudgedKind>;
}

/** One task's judge calls: asked through the call limiter, then applied. */
interface Job {
  readonly taskId: TaskId;
  readonly fingerprint: string;
  readonly controller: AbortController;
  readonly done: Promise<void>;
  finish(): void;
}

const PINNED_KIND_SOURCES: readonly TaskKind['source'][] = [
  TaskKindSource.Builder,
  TaskKindSource.Agent,
];

const rigorPinned = (task: TaskSizingState): boolean =>
  task.rigorSource === RigorSource.Builder || task.rigorSource === RigorSource.Agent;

/** What a judge answer depends on besides the text: the pins that decided what was asked. */
const pinsOf = (task: TaskSizingState): string =>
  JSON.stringify([
    rigorPinned(task),
    task.kinds
      .filter((k) => PINNED_KIND_SOURCES.includes(k.source))
      .map((k) => k.key)
      .sort(),
    [...task.kindsOff].sort(),
  ]);

export function createSizingService(deps: SizingDeps): SizingService {
  /**
   * Whether a task can be sized at all: open, never started, not a Workbench page, and not joining a batch.
   * A join writes its workstreams after its git and gh calls, so a task that is joining has started: its plan
   * is already fixed.
   */
  function sizable(task: TaskSizingState, taskId: TaskId): boolean {
    return (
      task.status === TaskStatus.Open &&
      !task.started &&
      task.passId === null &&
      deps.joiningProblem(taskId) === null
    );
  }

  let stopped = false;
  let calling = 0;
  const waiters: { readonly signal: AbortSignal; go(run: boolean): void }[] = [];

  /**
   * Makes one judge call when fewer than four are in flight, else after the ones ahead of it. Null when the
   * call was never made: its task's text changed while it waited, or the service stopped.
   */
  async function limited<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T | null> {
    if (calling >= MAX_CALLS_AT_ONCE) {
      // A waiter woken with true takes over the slot of the call that ended, so the count never dips.
      const run = await new Promise<boolean>((resolve) => {
        waiters.push({ signal, go: resolve });
      });
      if (!run) return null;
    } else {
      if (stopped || signal.aborted) return null;
      calling += 1;
    }
    try {
      return await call();
    } finally {
      handOnSlot();
    }
  }

  /**
   * A call ended: its slot goes straight to the first waiter still wanted, so no call starting in between can
   * take it as well, or is freed when none waits.
   */
  function handOnSlot(): void {
    for (;;) {
      const next = waiters.shift();
      if (next === undefined) {
        calling -= 1;
        return;
      }
      if (next.signal.aborted || stopped) {
        next.go(false);
        continue;
      }
      next.go(true);
      return;
    }
  }

  /**
   * Where the task works once its kinds are `kinds`: the placement rule's answer, which a pending join
   * into a batch can't take, so a move the rule would make then is left for later.
   */
  function placementFor(db: DbReader) {
    return (task: TaskDto, kinds: readonly TaskKind[]): Placement | undefined => {
      const proposed = placementAfterEdit({
        project: getProject(db, task.projectId),
        areas: task.areas,
        kinds,
        known: listKinds(db),
      });
      if (deps.joiningProblem(task.id) !== null && placementRuleMoves(task, proposed))
        return undefined;
      return proposed;
    };
  }

  /**
   * The rules' answer for a task whose text changed, in one write; the text's fingerprint, or null when
   * there was nothing to size. When `queued`, the same write records that the judge owes an answer for
   * this text, so a stop before it answers leaves the debt for the next start.
   */
  function sizeByRulesNow(taskId: TaskId, queued: boolean): string | null {
    const task = readTaskSizing(deps.state.db, taskId);
    if (task === null || !sizable(task, taskId)) return null;
    const fingerprint = sizingFingerprint(task);
    if (fingerprint === task.sizedFor) return null;
    // The judge's kinds stay until its new answer lands, so the placement rule doesn't flip back and forth;
    // with no judge to answer, the rules decide and they go.
    const keep = judgeAvailable(taskId)
      ? task.kinds.filter((k) => k.source === TaskKindSource.Judge)
      : [];
    const applied = deps.state.write((ctx) => {
      // The judge's answer about the old text no longer holds.
      deleteAppSetting(ctx, picturesNeedKey(taskId));
      const sizing = sizeByRules({
        task,
        kinds: listKinds(ctx.tx),
        judged: { kinds: keep },
      });
      return (
        applyTaskSizing(
          ctx,
          taskId,
          {
            fingerprint,
            kinds: sizing.kinds,
            owedFor: queued ? fingerprint : null,
            clearJudged: true,
            sizingCalls: {
              rigor: null,
              kinds: Object.fromEntries(
                Object.entries(task.sizingCalls.kinds).filter(([key]) =>
                  keep.some((k) => k.key === key),
                ),
              ),
            },
          },
          placementFor(ctx.tx),
        ) !== null
      );
    });
    return applied ? fingerprint : null;
  }

  const inflight = new Map<TaskId, Job>();

  /**
   * Whether the judge can be asked about the task at all: on, with a Decisions account, or with none on a project
   * whose own plan login answers in a session.
   */
  function judgeAvailable(taskId: TaskId): boolean {
    if (deps.judge.off) return false;
    const config = getJudgeConfig(deps.state.db);
    if (!config.enabled) return false;
    if (config.accountId !== null) return true;
    const project = getProject(deps.state.db, getTask(deps.state.db, taskId).projectId);
    return decidesInSession(getAccountRow(deps.state.db, project.accountId).kind);
  }

  /** The judge has nothing to do for this text: the debt recorded for it, if it is still the one owed, ends. */
  function forgiveDebt(job: Job): void {
    deps.state.write((ctx) => {
      clearSizingOwed(ctx, job.taskId, job.fingerprint);
    });
  }

  /**
   * Asks which of `kinds` the task touches: all in one call, and, when the model can't answer that, one choice a
   * kind. A call that was never made, or that the judge would refuse again (off, no key, stopped), asks no more.
   */
  async function judgeKinds(
    kinds: readonly KindDto[],
    asked: Asked & { readonly signal: AbortSignal },
    floor: number,
  ): Promise<KindsJudged> {
    const nothing: KindsJudged = { answered: [], read: new Map() };
    if (kinds.length === 0) return nothing;
    const together = await limited(asked.signal, () =>
      deps.judge.assess(kindsRequest(kinds, asked)),
    );
    if (together === null) return nothing;
    if (together.kind === 'answered')
      return { answered: [together.callId], read: readKinds(together) };
    if (together.reason !== 'error' && together.reason !== 'timeout') return nothing;
    const answered: JudgeCallId[] = [];
    const read = new Map<string, JudgedKind>();
    await Promise.all(
      kinds.map(async (kind) => {
        const answer = await limited(asked.signal, () =>
          deps.judge.choose(kindRequest(kind, asked)),
        );
        if (answer?.kind !== 'answered') return;
        answered.push(answer.callId);
        const said = readKind(answer, floor);
        if (said !== null) read.set(kind.key, said);
      }),
    );
    return { answered, read };
  }

  /** Asks the judge about the task as it stands and applies the answers in one write. */
  async function judgeTask(job: Job): Promise<void> {
    const asked = readTaskSizing(deps.state.db, job.taskId);
    if (
      asked === null ||
      !sizable(asked, job.taskId) ||
      sizingFingerprint(asked) !== job.fingerprint
    ) {
      forgiveDebt(job);
      return;
    }
    const config = getJudgeConfig(deps.state.db);
    const known = listKinds(deps.state.db);
    const implied = new Set(
      sizeByRules({ task: asked, kinds: known })
        .kinds.filter((k) => k.source === TaskKindSource.Rules)
        .map((k) => k.key),
    );
    const held = new Set(
      asked.kinds.filter((k) => PINNED_KIND_SOURCES.includes(k.source)).map((k) => k.key),
    );
    const askRigor = !rigorPinned(asked) && config.decisions[JudgeDecision.TaskRigor].enabled;
    const askKinds = config.decisions[JudgeDecision.TaskKinds].enabled
      ? known.filter(
          (k) => !held.has(k.key) && !asked.kindsOff.includes(k.key) && !implied.has(k.key),
        )
      : [];
    const askPictures = config.decisions[JudgeDecision.TaskPictures].enabled;
    if (!askRigor && askKinds.length === 0 && !askPictures) {
      forgiveDebt(job);
      return;
    }

    const goal = asked.goalId === null ? null : getGoal(deps.state.db, asked.goalId).title;
    const text = {
      state: sizingState(asked, goal),
      taskId: job.taskId,
      signal: job.controller.signal,
    };
    // Pictures are of pages: the judge also sees which of the task's areas are routed pages.
    const picturesText = askPictures
      ? {
          ...text,
          state: sizingState(asked, goal, [routedPagesLine(deps.routedPages(job.taskId))]),
        }
      : text;
    const [rigorAnswer, picturesAnswer, kinds] = await Promise.all([
      askRigor
        ? limited(job.controller.signal, () => deps.judge.choose(rigorRequest(text)))
        : Promise.resolve(null),
      askPictures
        ? limited(job.controller.signal, () => deps.judge.choose(picturesRequest(picturesText)))
        : Promise.resolve(null),
      judgeKinds(askKinds, text, config.decisions[JudgeDecision.TaskKinds].floor),
    ]);

    /** Answers that came back but that nothing applied: their calls end as stopped, not as acts. */
    const unapplied = (ctx: WriteContext): void => {
      for (const answer of [rigorAnswer, picturesAnswer])
        if (answer?.kind === 'answered')
          recordJudgeOutcome(ctx, answer.callId, JudgeOutcome.Stopped);
      for (const callId of kinds.answered) recordJudgeOutcome(ctx, callId, JudgeOutcome.Stopped);
    };

    // A stop cuts the calls short: the debt stays and the next start asks again, so the answers that came
    // back first are not applied and must not be counted as acts beside the ones that start asks for.
    if (stopped) {
      deps.state.write(unapplied);
      return;
    }

    deps.state.write((ctx) => {
      const now = readTaskSizing(ctx.tx, job.taskId);
      // The answers were asked for this text and these pins, of a task that has not started: anything
      // else and they are for a task that is no longer the one asked about.
      if (
        now === null ||
        !sizable(now, job.taskId) ||
        sizingFingerprint(now) !== job.fingerprint ||
        pinsOf(now) !== pinsOf(asked)
      ) {
        unapplied(ctx);
        clearSizingOwed(ctx, job.taskId, job.fingerprint);
        return;
      }
      const rigor =
        rigorAnswer === null
          ? null
          : readRigor(rigorAnswer, config.decisions[JudgeDecision.TaskRigor].floor);
      if (picturesAnswer?.kind === 'answered') {
        const need = readPicturesNeed(
          picturesAnswer,
          config.decisions[JudgeDecision.TaskPictures].floor,
        );
        if (need !== null)
          setAppSetting(ctx, picturesNeedKey(job.taskId), {
            need,
            callId: picturesAnswer.callId,
            at: ctx.now,
          });
      }
      // Only pictures were asked: the kinds the judge added earlier stay.
      if (!askRigor && askKinds.length === 0) {
        clearSizingOwed(ctx, job.taskId, job.fingerprint);
        return;
      }
      const judged: TaskKind[] = [];
      const calls: Record<string, JudgeCallId> = {};
      for (const kind of askKinds) {
        const read = kinds.read.get(kind.key);
        if (read === undefined) continue;
        calls[kind.key] = read.callId;
        if (read.touches) judged.push({ key: kind.key, source: TaskKindSource.Judge });
      }
      const sized = sizeByRules({
        task: now,
        kinds: listKinds(ctx.tx),
        judged: {
          kinds: judged,
          ...(rigor === null ? {} : { rigor: { value: rigor.value, reason: rigor.reason } }),
        },
      });
      applyTaskSizing(
        ctx,
        job.taskId,
        {
          fingerprint: job.fingerprint,
          kinds: sized.kinds,
          ...(sized.rigor === undefined
            ? {}
            : { rigor: sized.rigor.value, rigorReason: sized.rigor.reason }),
          sizingCalls: { rigor: rigor?.callId ?? null, kinds: calls },
          owedFor: null,
        },
        placementFor(ctx.tx),
      );
    });
  }

  /** Starts the judge for a task whose rules have just run; an older call for older text is cut short. */
  function enqueue(taskId: TaskId, fingerprint: string): void {
    inflight.get(taskId)?.controller.abort();
    let finish = (): void => undefined;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const job: Job = { taskId, fingerprint, controller: new AbortController(), done, finish };
    inflight.set(taskId, job);
    judgeTask(job)
      .catch((error: unknown) => {
        deps.log.error({ err: error, taskId }, 'could not size a task by the judge');
      })
      .finally(() => {
        if (inflight.get(taskId) === job) inflight.delete(taskId);
        job.finish();
      });
  }

  const criteriaInflight = new Map<TaskId, AbortController>();

  /** Whether acceptance can read a criterion during the run: the judge is on and its Acceptance decision is. */
  function acceptanceJudgeAvailable(taskId: TaskId): boolean {
    return (
      judgeAvailable(taskId) &&
      getJudgeConfig(deps.state.db).decisions[JudgeDecision.Acceptance].enabled
    );
  }

  /** Whether the judge may be asked to classify criteria: sizing's judge, with this decision switched on. */
  function criteriaJudgeAvailable(taskId: TaskId): boolean {
    return (
      judgeAvailable(taskId) &&
      getJudgeConfig(deps.state.db).decisions[JudgeDecision.CriteriaKind].enabled
    );
  }

  /** The mark a criterion no rule placed carries until the judge reads it, or when none will. */
  function unplacedMark(criterion: string, owed: boolean): CriterionMark {
    return owed
      ? {
          criterion,
          verifier: CriterionVerifier.Judge,
          phase: CriterionPhase.Run,
          why: NOT_CLASSIFIED_YET,
          by: 'rules',
        }
      : {
          criterion,
          verifier: CriterionVerifier.Builder,
          phase: CriterionPhase.AfterLanding,
          why: NO_JUDGE_WHY,
          by: 'rules',
        };
  }

  /**
   * Marks the task's criteria by rules at once, in one write, under a fingerprint of the criteria and what the
   * project can do. Null when the task's marks are already for these; else what the judge owes: the criteria no
   * rule placed, when it can be asked. `force` writes again for the same fingerprint (the start-up sweep).
   */
  function markByRulesNow(
    taskId: TaskId,
    force: boolean,
    judgeWanted: boolean,
  ): { readonly task: CriteriaTask; readonly fingerprint: string; readonly open: string[] } | null {
    const task = getTask(deps.state.db, taskId);
    if (task.status !== TaskStatus.Open) return null;
    const criteria = task.acceptanceCriteria;
    if (criteria.length === 0 && criterionMarksOf(deps.state.db, taskId).length === 0) return null;
    const project = getProject(deps.state.db, task.projectId);
    const caps: CriteriaCapabilities = {
      pullRequestChecks: project.delivery === Delivery.PullRequest,
      judgeReady: acceptanceJudgeAvailable(taskId),
    };
    const fingerprint = criteriaFingerprint(criteria, caps);
    if (!force && criterionMarksFingerprint(deps.state.db, taskId) === fingerprint) return null;
    const placed = criteria.map((c) => deps.classifyCriteria.byRules(c, caps));
    const open = criteria.filter((_, i) => placed[i] === null);
    const owed = criteriaJudgeAvailable(taskId) && judgeWanted && open.length > 0;
    deps.state.write((ctx) => {
      setCriterionMarks(
        ctx,
        taskId,
        criteria.map((c, i) => placed[i] ?? unplacedMark(c, owed)),
        fingerprint,
      );
    });
    return owed
      ? {
          task: {
            taskId,
            projectId: task.projectId,
            title: task.title,
            description: task.description,
            criteria,
          },
          fingerprint,
          open,
        }
      : null;
  }

  /** Asks the judge about the criteria no rule placed; its marks apply only while the marks are still for this text. */
  async function judgeCriteria(
    owedMarks: NonNullable<ReturnType<typeof markByRulesNow>>,
    controller: AbortController,
  ): Promise<void> {
    const { task, fingerprint } = owedMarks;
    const open = new Set(owedMarks.open);
    if (!(await deps.judge.ready(JudgeDecision.CriteriaKind, { projectId: task.projectId })))
      return;
    const { request } = criteriaRequest(task, open, controller.signal);
    const answer = await limited(controller.signal, () => deps.judge.assess(request));
    if (stopped || controller.signal.aborted) return;
    const judged = marksFromAnswer(deps.classifyCriteria, task, open, answer);
    if (judged.size === 0) return;
    deps.state.write((ctx) => {
      if (criterionMarksFingerprint(ctx.tx, task.taskId) !== fingerprint) return;
      setCriterionMarks(
        ctx,
        task.taskId,
        criterionMarksOf(ctx.tx, task.taskId).map((m) => judged.get(m.criterion) ?? m),
        fingerprint,
      );
    });
  }

  /**
   * Asks the judge again about the criteria still "not classified yet", for a task whose marks stand: the
   * launch calls it when it finds the judge ready. Marks the judge already placed are left alone.
   */
  function askAgain(taskId: TaskId): void {
    try {
      if (!criteriaJudgeAvailable(taskId)) return;
      const task = getTask(deps.state.db, taskId);
      const fingerprint = criterionMarksFingerprint(deps.state.db, taskId);
      if (task.status !== TaskStatus.Open || fingerprint === null) return;
      const open = criterionMarksOf(deps.state.db, taskId)
        .filter(
          (m) =>
            m.by === 'rules' && (m.why === NOT_CLASSIFIED_YET || m.why === UNREAD_DURING_RUN_WHY),
        )
        .map((m) => m.criterion);
      if (open.length === 0) return;
      criteriaInflight.get(taskId)?.abort();
      const controller = new AbortController();
      criteriaInflight.set(taskId, controller);
      judgeCriteria(
        {
          task: {
            taskId,
            projectId: task.projectId,
            title: task.title,
            description: task.description,
            criteria: task.acceptanceCriteria,
          },
          fingerprint,
          open,
        },
        controller,
      )
        .catch((error: unknown) => {
          deps.log.error({ err: error, taskId }, "could not classify a task's criteria");
        })
        .finally(() => {
          if (criteriaInflight.get(taskId) === controller) criteriaInflight.delete(taskId);
        });
    } catch (error) {
      deps.log.error({ err: error, taskId }, "could not classify a task's criteria");
    }
  }

  /** Classifies a task's criteria: rules now, the judge's reading after. A failure here never fails sizing. */
  function classifyCriteriaOf(taskId: TaskId, opts: { force: boolean; judge: boolean }): void {
    try {
      const owedMarks = markByRulesNow(taskId, opts.force, opts.judge);
      if (owedMarks === null) return;
      criteriaInflight.get(taskId)?.abort();
      const controller = new AbortController();
      criteriaInflight.set(taskId, controller);
      judgeCriteria(owedMarks, controller)
        .catch((error: unknown) => {
          deps.log.error({ err: error, taskId }, "could not classify a task's criteria");
        })
        .finally(() => {
          if (criteriaInflight.get(taskId) === controller) criteriaInflight.delete(taskId);
        });
    } catch (error) {
      deps.log.error({ err: error, taskId }, "could not mark a task's criteria");
    }
  }

  const unsubscribe = deps.bus.subscribe((event) => {
    if (event.type !== EventType.TaskCreated && event.type !== EventType.TaskChanged) return;
    const id = TaskId.safeParse(event.entityId);
    if (!id.success) return;
    try {
      // A closed task's stored pictures answer is of no use: it is dropped as the task closes.
      const closed = readTaskSizing(deps.state.db, id.data)?.status !== TaskStatus.Open;
      if (closed && getAppSetting(deps.state.db, picturesNeedKey(id.data)) !== undefined)
        deps.state.write((ctx) => {
          deleteAppSetting(ctx, picturesNeedKey(id.data));
        });
      // A pass copy's setup task is planned as it is made; no judge sizes it.
      if (isSetupTask(deps.state.db, id.data)) return;
      const judge = judgeAvailable(id.data);
      const fingerprint = sizeByRulesNow(id.data, judge);
      if (fingerprint !== null && judge) enqueue(id.data, fingerprint);
    } catch (error) {
      deps.log.error({ err: error, taskId: id.data }, 'could not size a task');
    }
    // A started task is marked too: marks are advice.
    classifyCriteriaOf(id.data, { force: false, judge: true });
  });

  return {
    settled(taskIds, timeoutMs = JUDGE_TIMEOUT_MS) {
      const pending = taskIds.flatMap((id) => inflight.get(id)?.done ?? []);
      if (pending.length === 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const timer = deps.clock.setTimeout(resolve, timeoutMs);
        void Promise.all(pending).then(() => {
          timer.cancel();
          resolve();
        });
      });
    },
    askAgain,
    sweep() {
      // Answers kept for tasks that closed while the daemon was down, or before answers were dropped on close.
      try {
        deps.state.write(sweepPicturesNeeds);
      } catch (error) {
        deps.log.error({ err: error }, 'could not sweep the stored pictures answers');
      }
      const since = deps.clock.now().getTime() - SWEEP_JUDGES_WITHIN_MS;
      for (const { id, createdAt } of listUnsizedTasks(deps.state.db)) {
        try {
          const queued = Date.parse(createdAt) >= since && judgeAvailable(id);
          const fingerprint = sizeByRulesNow(id, queued);
          if (fingerprint !== null && queued) enqueue(id, fingerprint);
        } catch (error) {
          deps.log.error({ err: error, taskId: id }, 'could not size a task');
        }
      }
      // Criteria never marked, or still owed the judge's reading when the daemon last stopped.
      for (const { id, createdAt } of listTasksNeedingMarks(deps.state.db, NOT_CLASSIFIED_YET)) {
        try {
          if (isSetupTask(deps.state.db, id)) continue;
        } catch (error) {
          deps.log.error({ err: error, taskId: id }, "could not mark a task's criteria");
          continue;
        }
        classifyCriteriaOf(id, { force: true, judge: Date.parse(createdAt) >= since });
      }
      // Tasks whose judge call was cut off by the last stop: asked again when still wanted, else forgiven.
      for (const { id, updatedAt, owedFor } of listOwedTasks(deps.state.db)) {
        if (inflight.has(id)) continue;
        try {
          const task = readTaskSizing(deps.state.db, id);
          const wanted =
            task !== null &&
            Date.parse(updatedAt) >= since &&
            sizable(task, id) &&
            sizingFingerprint(task) === owedFor;
          if (wanted && judgeAvailable(id)) enqueue(id, owedFor);
          else if (!wanted)
            deps.state.write((ctx) => {
              clearSizingOwed(ctx, id, owedFor);
            });
        } catch (error) {
          deps.log.error({ err: error, taskId: id }, 'could not size a task');
        }
      }
    },
    stop() {
      unsubscribe();
      stopped = true;
      for (const job of inflight.values()) job.controller.abort();
      for (const controller of criteriaInflight.values()) controller.abort();
      // Calls still waiting for a turn are never made.
      for (const waiter of waiters.splice(0)) waiter.go(false);
    },
  };
}
