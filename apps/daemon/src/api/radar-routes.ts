import type {
  FindingDiscussBody,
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

// Typed from contracts alone: the desktop typechecks the API's types, so this file must not reach the daemon.

/** What the HTTP routes call. */
export interface RadarRoutes {
  start(body: StartResearchRunBody): ResearchRunDto;
  list(): ResearchRunDto[];
  detail(id: ResearchRunId): ResearchRunDetailDto;
  finding(id: ResearchFindingId): ResearchFindingDto;
  task(id: ResearchFindingId, body: FindingTaskBody): Promise<ResearchFindingDto>;
  notDoing(id: ResearchFindingId, body: FindingNotDoingBody): ResearchFindingDto;
  principle(id: ResearchFindingId, body: FindingPrincipleBody): ResearchFindingDto;
  discuss(id: ResearchFindingId, body: FindingDiscussBody): ResearchFindingDto;
  reopen(id: ResearchFindingId): ResearchFindingDto;
  forTask(taskId: TaskId): TaskRadarFindingDto;
}
