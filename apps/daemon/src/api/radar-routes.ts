import type {
  Answerer,
  FindingDecisionBody,
  FindingDiscussBody,
  FindingNotDoingBody,
  FindingPrincipleBody,
  FindingTaskBody,
  RadarSearchDto,
  ReportDiscussBody,
  ReportDiscussDto,
  RadarSearchStatusDto,
  RunTargetDto,
  RunTargetQuery,
  RadarSettingsDto,
  ResearchTopicDetailDto,
  ResearchTopicDto,
  ResearchTopicId,
  ResearchTopicListDto,
  ResearchTopicPatch,
  ProjectId,
  StartTopicDraftBody,
  TopicRecommendationsDto,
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

export interface RadarRoutes {
  start(body: StartResearchRunBody): ResearchRunDto;
  list(): ResearchRunDto[];
  detail(id: ResearchRunId): ResearchRunDetailDto;
  finding(id: ResearchFindingId): ResearchFindingDto;
  task(id: ResearchFindingId, body: FindingTaskBody): Promise<ResearchFindingDto>;
  notDoing(id: ResearchFindingId, body: FindingNotDoingBody): ResearchFindingDto;
  principle(id: ResearchFindingId, body: FindingPrincipleBody): ResearchFindingDto;
  /** Records a decision the run proposed for the finding. */
  decision(id: ResearchFindingId, body: FindingDecisionBody): ResearchFindingDto;
  discuss(id: ResearchFindingId, body: FindingDiscussBody): ResearchFindingDto;
  /** A chat about the whole report; changes no finding. */
  discussReport(id: ResearchRunId, body: ReportDiscussBody): ReportDiscussDto;
  /** Archives a settled one-off check or brings it back; a 409 names why not. An archived report's open card closes. */
  archiveRun(id: ResearchRunId, archived: boolean): ResearchRunDto;
  /** Names a report; the builder's name replaces the one the run filed. */
  renameRun(id: ResearchRunId, name: string): ResearchRunDto;
  reopen(id: ResearchFindingId): ResearchFindingDto;
  forTask(taskId: TaskId): TaskRadarFindingDto;
  topics(): ResearchTopicListDto;
  topic(id: ResearchTopicId): ResearchTopicDetailDto;
  recommendations(project: ProjectId): Promise<TopicRecommendationsDto>;
  draftTopic(body: StartTopicDraftBody): ResearchTopicDto;
  /** Starts a draft's conversation, once; the topic comes back with its chat. */
  startTopicConversation(id: ResearchTopicId, by: Answerer): ResearchTopicDto;
  patchTopic(id: ResearchTopicId, patch: ResearchTopicPatch): ResearchTopicDto;
  saveTopic(id: ResearchTopicId): ResearchTopicDto;
  pauseTopic(id: ResearchTopicId): ResearchTopicDto;
  resumeTopic(id: ResearchTopicId): ResearchTopicDto;
  deleteTopic(id: ResearchTopicId): Promise<void>;
  /** Run Now; on a draft, Run Once Now. */
  runTopic(id: ResearchTopicId): ResearchRunDto;
  settings(): RadarSettingsDto;
  putSettings(body: RadarSettingsDto): RadarSettingsDto;
  searchStatus(): RadarSearchStatusDto;
  /** The project and account a run over these projects would use. */
  runTarget(query: RunTargetQuery): RunTargetDto;
  search(query: string): RadarSearchDto;
}
