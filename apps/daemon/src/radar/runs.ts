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
  type ConversationId,
  type FileReportInput,
  type KnowledgeTarget,
  type ProjectDto,
  type ResearchRunId,
  type ResearchRunDto,
  type StartResearchRunBody,
} from '@10db/contracts';
import {
  failResearchRun,
  fileResearchReport,
  getProject,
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
import { BUSY, type ExploreEngine, type TurnEnd } from '../conversation';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { radarStarterLine } from './first-message';
import { postRunNotice, type RunNoticeInbox } from './report-notice';

// A Radar run's lifecycle: made by Research It, opened as a conversation of its own on the explore engine,
// settled once, by the report it files, by a turn that ends without one, or by its deadline.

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
}

export interface RadarRuns {
  /** Starts a run over the chosen projects. Throws `InvalidError` with none to read. */
  start(body: StartResearchRunBody): ResearchRunDto;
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
    const projectId = run.projectIds[0];
    if (projectId === undefined) return;
    try {
      postRunNotice(deps.inbox, projectId, run);
    } catch (error) {
      log.warn({ err: error, runId: id }, 'a radar notice was not posted');
    }
  };

  const timeOut = (flight: Flight): void => {
    const done = (): void => {
      settle(flight, 'The run did not finish within 30 minutes');
    };
    engine.stop(flight.conversationId).then(done, (error: unknown) => {
      log.warn({ err: error, runId: flight.runId }, 'a timed-out radar run did not stop');
      done();
    });
  };

  return {
    start(body) {
      const projects =
        'all' in body.projects
          ? listActiveProjects(state.db)
          : [...new Set(body.projects.ids)].map((id) => getProject(state.db, id));
      const first = projects[0];
      if (first === undefined)
        throw new InvalidError('Add a project before asking Radar to check one.');
      const all = 'all' in body.projects;
      const { run, conversationId } = state.write((ctx) => {
        const row = insertResearchRun(ctx, {
          trigger: ResearchTrigger.ResearchIt,
          input: body.text,
          projectIds: projects.map((p) => p.id),
          allProjects: all,
          target: targetOf(projects, all),
          searchMode: ResearchSearchMode.None,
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
          body: { text: radarStarterLine(body.text) },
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
      notify(flight.runId);
      retireAfter(flight);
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
      for (const flight of flights.values()) flight.deadline?.cancel();
    },
  };
}
