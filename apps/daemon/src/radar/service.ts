import type {
  ConversationId,
  FileReportInput,
  FindingNotDoingBody,
  FindingPrincipleBody,
  FindingTaskBody,
  ResearchFindingDto,
  ResearchFindingId,
  ResearchRunDetailDto,
  ResearchRunDto,
  ResearchRunId,
  StartResearchRunBody,
  TaskId,
  TaskRadarFindingDto,
} from '@10db/contracts';
import { findOpenByFoldKey, getProject, listResearchRuns, requireResearchRun } from '@10db/db';
import type { ApiServices } from '../api';
import type { ChatService } from '../chat';
import type { StateStore } from '../events';
import type { InboxService } from '../inbox';
import { clearRunCard } from './report-notice';
import type { RadarRuns } from './runs';
import { createRadarTriage } from './triage';

/** What the HTTP routes call. */
export interface RadarRoutes {
  start(body: StartResearchRunBody): ResearchRunDto;
  list(): ResearchRunDto[];
  detail(id: ResearchRunId): ResearchRunDetailDto;
  task(id: ResearchFindingId, body: FindingTaskBody): Promise<ResearchFindingDto>;
  notDoing(id: ResearchFindingId, body: FindingNotDoingBody): ResearchFindingDto;
  principle(id: ResearchFindingId, body: FindingPrincipleBody): ResearchFindingDto;
  discuss(id: ResearchFindingId): ResearchFindingDto;
  reopen(id: ResearchFindingId): ResearchFindingDto;
  forTask(taskId: TaskId): TaskRadarFindingDto;
}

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
  readonly chat: Pick<ChatService, 'create' | 'send' | 'open'>;
}

export function createRadar(deps: RadarDeps): Radar {
  const { runs } = deps;
  const list = () => listResearchRuns(deps.state.db);
  const triage = createRadarTriage(
    {
      ...deps,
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
      task: (id, body) => triage.task(id, body),
      notDoing: (id, body) => triage.notDoing(id, body),
      principle: (id, body) => triage.principle(id, body),
      discuss: (id) => triage.discuss(id),
      reopen: (id) => triage.reopen(id),
      forTask: (taskId) => triage.forTask(taskId),
    },
  };
}
