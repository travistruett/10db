import {
  InvalidError,
  type ConversationId,
  type FileReportInput,
  type RadarSettingsDto,
} from '@10db/contracts';
import {
  findAccountRow,
  findOpenByFoldKey,
  getProject,
  getRadarSettings,
  listResearchRuns,
  requireResearchRun,
  searchRadar,
  setRadarSettings,
} from '@10db/db';
import type { ApiServices, RadarRoutes } from '../api';
import type { ChatService } from '../chat';
import type { StateStore } from '../events';
import type { InboxService } from '../inbox';
import { clearRunCard, closeRunCard } from './report-notice';
import { radarRunTarget } from './account';
import { radarSearchStatus } from './search-status';
import type { RadarSchedule } from './schedule';
import type { RadarRuns } from './runs';
import type { RadarTopics } from './topics';
import { createRadarTriage } from './triage';

/** What 10db's own server calls for a Radar run's session. */
export interface RadarSessionTools {
  fileReport(
    conversationId: ConversationId,
    input: FileReportInput,
  ): { filed: true; findings: number };
}

export interface Radar {
  readonly routes: RadarRoutes;
  readonly tools: RadarSessionTools;
  /** The lifecycle the owner's hooks report to. */
  readonly runs: RadarRuns;
}

export interface RadarDeps {
  readonly state: StateStore;
  /** Made first, since the engine's owner hooks report to it; the routes join it once services exist. */
  readonly runs: RadarRuns;
  readonly inbox: Pick<InboxService, 'flag' | 'notice' | 'resolve'>;
  readonly services: Pick<ApiServices, 'createTask' | 'recordDecision' | 'createPrinciple'>;
  readonly chat: Pick<ChatService, 'create' | 'send' | 'open' | 'get'>;
  readonly topics: RadarTopics;
  readonly schedule: Pick<RadarSchedule, 'rearm'>;
}

export function createRadar(deps: RadarDeps): Radar {
  const { runs } = deps;
  const list = () => listResearchRuns(deps.state.db);
  const triage = createRadarTriage(
    {
      ...deps,
      archived: (run) => {
        const projectId = run.projectIds[0];
        if (projectId === undefined) return;
        closeRunCard(
          deps.inbox,
          (foldKey) => findOpenByFoldKey(deps.state.db, projectId, foldKey),
          run,
          'The report was archived',
        );
      },
      changed: (run) => {
        const projectId = run.projectIds[0];
        if (projectId === undefined) return;
        clearRunCard(
          deps.inbox,
          (foldKey) =>
            findOpenByFoldKey(deps.state.db, getProject(deps.state.db, projectId).id, foldKey),
          run,
        );
      },
    },
    list,
  );
  const putSettings = (body: RadarSettingsDto): RadarSettingsDto => {
    if (
      body.everywhereAccountId !== null &&
      findAccountRow(deps.state.db, body.everywhereAccountId) === undefined
    )
      throw new InvalidError('That account is not one of the builder’s.');
    deps.state.write((ctx) => {
      setRadarSettings(ctx, body);
    });
    // The Radar Schedule switch (stored as `paused`), and the account and caps, change what the schedule and the next run do.
    deps.schedule.rearm();
    return getRadarSettings(deps.state.db);
  };
  return {
    runs,
    tools: { fileReport: (conversationId, input) => runs.fileReport(conversationId, input) },
    routes: {
      start: (body) => runs.start(body),
      list,
      detail: (id) => {
        requireResearchRun(deps.state.db, id);
        return triage.detail(id);
      },
      finding: (id) => triage.finding(id),
      task: (id, body) => triage.task(id, body),
      notDoing: (id, body) => triage.notDoing(id, body),
      principle: (id, body) => triage.principle(id, body),
      decision: (id, body) => triage.decision(id, body),
      discuss: (id, body) => triage.discuss(id, body),
      discussReport: (id, body) => triage.discussReport(id, body),
      archiveRun: (id, archived) => triage.archiveRun(id, archived),
      renameRun: (id, name) => triage.rename(id, name),
      reopen: (id) => triage.reopen(id),
      forTask: (taskId) => triage.forTask(taskId),
      topics: () => deps.topics.list(),
      topic: (id) => deps.topics.detail(id),
      recommendations: (project) => deps.topics.recommendations(project),
      draftTopic: (body) => deps.topics.draft(body),
      startTopicConversation: (id) => deps.topics.conversation(id),
      patchTopic: (id, patch) => deps.topics.patch(id, patch),
      saveTopic: (id) => deps.topics.save(id),
      pauseTopic: (id) => deps.topics.pause(id),
      resumeTopic: (id) => deps.topics.resume(id),
      deleteTopic: (id) => deps.topics.remove(id),
      runTopic: (id) => deps.topics.run(id),
      settings: () => getRadarSettings(deps.state.db),
      putSettings: (body) => putSettings(body),
      searchStatus: () => radarSearchStatus(deps.state.db),
      runTarget: (query) =>
        radarRunTarget(
          deps.state.db,
          query.projects === 'all' ? { all: true } : { ids: query.projects },
          query.account ?? null,
        ),
      search: (query) => ({ hits: searchRadar(deps.state.db, query) }),
    },
  };
}
