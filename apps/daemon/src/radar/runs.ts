import {
  ConflictError,
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  InvalidError,
  KnowledgeScope,
  ResearchSearchMode,
  ResearchTrigger,
  TellMe,
  type AccountId,
  type ConversationId,
  type Effort,
  type FileReportInput,
  type KnowledgeTarget,
  type ProjectDto,
  type ResearchProjects,
  type ResearchRunId,
  type ResearchRunDto,
  type ResearchTopicId,
  type StartResearchRunBody,
} from '@10db/contracts';
import {
  addResearchRunTokens,
  failResearchRun,
  findAccountRow,
  fileResearchReport,
  getProject,
  getRadarSettings,
  getResearchTopic,
  insertConversation,
  insertItem,
  insertResearchRun,
  listActiveProjects,
  listUnsettledResearchRuns,
  listResearchFindings,
  requireResearchRun,
  toResearchRunDto,
  type ConversationRow,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import {
  BUSY,
  windDown,
  type ExploreEngine,
  type ExploreUsage,
  type TurnEnd,
  type WindDown,
} from '../conversation';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { radarStarterLine } from './first-message';
import { postRunNotice, type RunNoticeInbox } from './report-notice';

// A Radar run's lifecycle: made by Check, opened as a conversation of its own on the explore engine,
// settled once, by the report it files, by a turn that ends without one, or by its deadline.

/** The fewest milliseconds between two writes of a run's token count. */
const TOKEN_WRITE_MS = 3000;

/** How long a run may work before 10db stops it. */
export const RADAR_DEADLINE_MS = 30 * 60_000;

interface Flight {
  readonly runId: ResearchRunId;
  readonly conversationId: ConversationId;
  deadline: Timer | null;
  /** The reason a start failed, when it did. */
  error: string | null;
  busySeen: boolean;
  settled: boolean;
  /** The most tokens the run may use before 10db stops it. */
  readonly capTokens: number;
  /** The tokens the session has used so far, as last reported. */
  seen: number;
  /** The part of `seen` written to the run. */
  tokens: number;
  /** When the count was last written, so a run's many usage reports write at most once in a few seconds. */
  countedAt: number;
  /** Set from the filed report until its turn ends. */
  windDown: WindDown | null;
}

/** What starts a run: a Check box, a topic's rhythm, or Run Now. */
export interface RunStart {
  readonly trigger: ResearchTrigger;
  readonly input: string;
  readonly projects: ResearchProjects;
  /** The topic the run belongs to; its cap and tell-me apply. */
  readonly topicId?: ResearchTopicId;
  /** The model and effort the run asks for; a topic's run takes its topic's, null is the account's default. */
  readonly model?: string | null;
  readonly effort?: Effort | null;
  /** The account the run is billed to, when the builder picked one; an unknown account is refused. */
  readonly accountId?: AccountId | null;
}

export interface RadarRuns {
  /** Starts a run over the chosen projects. Throws `InvalidError` with none to read. */
  start(body: StartResearchRunBody): ResearchRunDto;
  /** Starts a run for any trigger. Throws `InvalidError` with no project to read. */
  begin(spec: RunStart): ResearchRunDto;
  /** The session's usage so far: a run past its cap is stopped. */
  usage(conversationId: ConversationId, usage: ExploreUsage): void;
  /** The run's one report, from its session. A refused report leaves the run running. */
  fileReport(
    conversationId: ConversationId,
    input: FileReportInput,
  ): { filed: true; findings: number };
  run(id: ResearchRunId): ResearchRunDto;
  /** Settles every run a restart left running, as failed. */
  recover(): void;
  startFailed(conversationId: ConversationId, message: string): void;
  turnEnded(conv: ConversationRow, end: TurnEnd): void;
  stateChanged(conv: ConversationRow, to: ConversationState): void;
  stop(): void;
}

export interface RadarRunsDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly log: Logger;
  readonly engine: Pick<ExploreEngine, 'queued' | 'retire' | 'unretire' | 'stop'>;
  readonly inbox: RunNoticeInbox;
}

/** The target a run's Knowledge goes to: the one project's scope, else the builder's own. */
function targetOf(projects: readonly ProjectDto[], all: boolean): KnowledgeTarget {
  const only = projects[0];
  return only !== undefined && projects.length === 1 && !all
    ? { scope: KnowledgeScope.Project, projectId: only.id }
    : { scope: KnowledgeScope.You };
}

export function createRadarRuns(deps: RadarRunsDeps): RadarRuns {
  const { state, clock, log, engine } = deps;
  const flights = new Map<ConversationId, Flight>();
  let stopped = false;

  const dtoOf = (id: ResearchRunId): ResearchRunDto => {
    const row = requireResearchRun(state.db, id);
    return toResearchRunDto(row, listResearchFindings(state.db, id));
  };

  const retireAfter = (flight: Flight): void => {
    // What the closing turn of a filed run used came in after the report was counted.
    countTokens(flight);
    clock.setTimeout(() => {
      engine
        .retire(flight.conversationId)
        .catch((error: unknown) => {
          log.warn({ err: error, runId: flight.runId }, 'a radar conversation was not retired');
        })
        .finally(() => {
          flights.delete(flight.conversationId);
        });
    }, 0);
  };

  /** Ends the flight once; a run that has not filed fails with `reason`. */
  const settle = (flight: Flight, reason: string): void => {
    if (flight.settled || stopped) return;
    flight.settled = true;
    flight.deadline?.cancel();
    countTokens(flight);
    try {
      const failed = state.write((ctx) => failResearchRun(ctx, flight.runId, reason));
      if (failed) notify(flight.runId);
    } catch (error) {
      log.error({ err: error, runId: flight.runId }, 'a radar run could not be settled');
    }
    retireAfter(flight);
  };

  const notify = (id: ResearchRunId): void => {
    const run = dtoOf(id);
    const projectId = run.projectIds[0] ?? firstActiveProject();
    if (projectId === undefined) return;
    try {
      const topic = run.topicId === null ? null : getResearchTopic(state.db, run.topicId);
      // Only a scheduled report is quiet by default; Check and Run Now are the builder's own asks.
      const tellMe = topic?.tellMe ?? getRadarSettings(state.db).tellMe;
      postRunNotice(deps.inbox, projectId, run, {
        label: run.name ?? topic?.name ?? null,
        everyReport: run.trigger === ResearchTrigger.Scheduled && tellMe === TellMe.Every,
      });
    } catch (error) {
      log.warn({ err: error, runId: id }, 'a radar notice was not posted');
    }
  };

  /** Writes the tokens seen but not yet counted to the run. */
  const countTokens = (flight: Flight): void => {
    const delta = flight.seen - flight.tokens;
    if (delta <= 0) return;
    flight.tokens = flight.seen;
    flight.countedAt = clock.now().getTime();
    try {
      state.write((ctx) => {
        addResearchRunTokens(ctx, flight.runId, delta);
      });
    } catch (error) {
      log.warn({ err: error, runId: flight.runId }, 'a radar run’s tokens were not counted');
    }
  };

  /** Stops the session and settles the run failed with `reason`, which a turn end that races it must not replace. */
  const stopWith = (flight: Flight, reason: string): void => {
    flight.error ??= reason;
    const done = (): void => {
      settle(flight, reason);
    };
    engine.stop(flight.conversationId).then(done, (error: unknown) => {
      log.warn({ err: error, runId: flight.runId }, 'a radar run did not stop');
      done();
    });
  };

  const timeOut = (flight: Flight): void => {
    stopWith(flight, 'The run did not finish within 30 minutes');
  };

  const firstActiveProject = () => listActiveProjects(state.db)[0]?.id;

  const begin = (spec: RunStart): ResearchRunDto => {
    const projects =
      'all' in spec.projects
        ? listActiveProjects(state.db)
        : [...new Set(spec.projects.ids)].map((id) => getProject(state.db, id));
    const first = projects[0];
    if (first === undefined)
      throw new InvalidError('Add a project before asking Radar to check one.');
    const all = 'all' in spec.projects;
    const own = spec.accountId ?? null;
    if (own !== null && findAccountRow(state.db, own)?.archived !== false)
      throw new InvalidError('That account is not connected. Pick another model.');
    const topic = spec.topicId === undefined ? null : getResearchTopic(state.db, spec.topicId);
    const { run, conversationId } = state.write((ctx) => {
      const row = insertResearchRun(ctx, {
        trigger: spec.trigger,
        input: spec.input,
        ...(spec.topicId === undefined ? {} : { topicId: spec.topicId }),
        projectIds: projects.map((p) => p.id),
        allProjects: all,
        target: targetOf(projects, all),
        searchMode: ResearchSearchMode.None,
        model: spec.model !== undefined ? spec.model : (topic?.model ?? null),
        effort: spec.effort !== undefined ? spec.effort : (topic?.effort ?? null),
        accountId: spec.accountId ?? null,
      });
      const conv = insertConversation(ctx, {
        projectId: first.id,
        owner: { kind: ConversationOwnerKind.Radar, id: row.id },
        profile: ConversationProfile.Explore,
        state: ConversationState.IdleCold,
      });
      insertItem(ctx, conv.id, {
        author: ConversationItemAuthor.Builder,
        kind: ConversationItemKind.Message,
        body: { text: radarStarterLine(spec.input) },
      });
      return { run: row, conversationId: conv.id };
    });
    const flight: Flight = {
      runId: run.id,
      conversationId,
      deadline: null,
      error: null,
      busySeen: false,
      settled: false,
      capTokens: topic?.capTokens ?? getRadarSettings(state.db).capTokens,
      seen: 0,
      tokens: 0,
      countedAt: 0,
      windDown: null,
    };
    flights.set(conversationId, flight);
    flight.deadline = clock.setTimeout(() => {
      timeOut(flight);
    }, RADAR_DEADLINE_MS);
    try {
      engine.unretire(conversationId);
      engine.queued(conversationId);
    } catch (error) {
      settle(flight, error instanceof Error ? error.message : String(error));
    }
    return dtoOf(run.id);
  };

  return {
    start: (body) =>
      begin({
        trigger: ResearchTrigger.ResearchIt,
        input: body.text,
        projects: body.projects,
        ...(body.model === undefined ? {} : { model: body.model }),
        ...(body.effort === undefined ? {} : { effort: body.effort }),
        ...(body.accountId === undefined ? {} : { accountId: body.accountId }),
      }),

    begin,

    usage(conversationId, usage) {
      const flight = flights.get(conversationId);
      if (flight === undefined || stopped) return;
      const total = usage.uncachedInputTokens + usage.cacheWriteTokens + usage.outputTokens;
      if (total <= flight.seen) return;
      flight.seen = total;
      // A run that has ended is past its cap's say: its tokens are only counted.
      if (flight.settled) return;
      const overCap = total > flight.capTokens;
      // Written at most every few seconds, and at once past the cap; a run's end writes what was held back.
      if (overCap || clock.now().getTime() - flight.countedAt >= TOKEN_WRITE_MS)
        countTokens(flight);
      if (overCap && flight.error === null)
        stopWith(
          flight,
          `Stopped at its cap of ${flight.capTokens.toLocaleString('en-US')} tokens`,
        );
    },

    fileReport(conversationId, input) {
      const flight = flights.get(conversationId);
      if (flight === undefined || flight.settled)
        throw new ConflictError('This run has already ended, so it files nothing more.');
      const run = requireResearchRun(state.db, flight.runId);
      for (const finding of input.findings)
        if (finding.projectId !== undefined && !run.projectIds.includes(finding.projectId))
          throw new InvalidError(
            `Finding "${finding.title}" names project ${finding.projectId}, which this run does not read. Leave projectId out or use one of: ${run.projectIds.join(', ')}.`,
          );
      state.write((ctx) => fileResearchReport(ctx, flight.runId, input));
      flight.settled = true;
      flight.deadline?.cancel();
      countTokens(flight);
      notify(flight.runId);
      flight.windDown = windDown(clock, () => {
        retireAfter(flight);
      });
      return { filed: true, findings: input.findings.length };
    },

    run: dtoOf,

    recover() {
      for (const id of listUnsettledResearchRuns(state.db)) {
        const failed = state.write((ctx) =>
          failResearchRun(ctx, id, 'The daemon restarted before the run finished'),
        );
        if (failed) notify(id);
      }
    },

    startFailed(conversationId, message) {
      const flight = flights.get(conversationId);
      if (flight !== undefined) flight.error = message;
    },

    turnEnded(conv, end) {
      const flight = flights.get(conv.id);
      if (flight === undefined) return;
      flight.windDown?.turnOver();
      countTokens(flight);
      settle(
        flight,
        flight.error ??
          (end.how === 'failed'
            ? 'The session ended in error'
            : end.how === 'stopped'
              ? 'The run was stopped'
              : 'The run ended without filing a report'),
      );
    },

    stateChanged(conv, to) {
      const flight = flights.get(conv.id);
      if (flight === undefined) return;
      if (BUSY.has(to)) {
        flight.busySeen = true;
        return;
      }
      if (!flight.busySeen || to === ConversationState.IdleWarm) return;
      settle(
        flight,
        flight.error ??
          (to === ConversationState.PausedAccount
            ? 'The account is paused for its usage limit'
            : to === ConversationState.EndedError
              ? 'The session ended in error'
              : 'The run ended without filing a report'),
      );
    },

    stop() {
      stopped = true;
      for (const flight of flights.values()) {
        flight.deadline?.cancel();
        flight.windDown?.cancel();
      }
    },
  };
}
