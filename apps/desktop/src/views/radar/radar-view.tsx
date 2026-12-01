import type {
  ProjectId,
  ResearchRunId,
  ResearchTopicId,
  TaskId,
  TopicStarterId,
} from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useResearchRuns } from '../../daemon/radar-queries';
import { useResearchTopics } from '../../daemon/radar-topic-queries';
import { useFrameSlots } from '../../shell/frame-slots';
import { useSelectedProject } from '../../shell/selected-project';
import { RadarHome } from './radar-home';
import { RadarPanel } from './radar-panel';
import { RadarTaskDrawer } from './radar-task-drawer';
import { ReportPage } from './report-page';
import { TopicRoute } from './topic-route';

export interface RadarViewProps {
  /** The page's project filter; absent shows every project. */
  readonly project?: ProjectId | undefined;
  /** The task whose drawer is open over the report. */
  readonly task?: TaskId | undefined;
  /** The report open; absent shows the home page. */
  readonly runId: ResearchRunId | undefined;
  /** The topic open, or `new` while New Topic starts its draft. */
  readonly topicId?: ResearchTopicId | 'new' | undefined;
  /** The one-off run New Topic starts from (Track This). */
  readonly from?: ResearchRunId | undefined;
  /** The starter topic whose brief New Topic starts from. */
  readonly starter?: TopicStarterId | undefined;
}

/** Radar: its panel of reports, and either the home page or one report. */
export function RadarView({ project, task, runId, topicId, from, starter }: RadarViewProps) {
  const { projects, project: railProject } = useSelectedProject();
  const runs = useResearchRuns();
  const topics = useResearchTopics();
  const navigate = useNavigate();
  const { closeSheet } = useFrameSlots();
  const filter = project ?? null;
  const list = projects.data ?? [];
  return (
    <>
      <RadarPanel
        runs={runs.data?.runs ?? []}
        topics={topics.data?.topics ?? []}
        projects={list}
        filter={filter}
        selectedRunId={runId}
        selectedTopicId={topicId === 'new' ? undefined : topicId}
        onPicked={closeSheet}
      />
      {topicId !== undefined ? (
        <TopicRoute
          topicId={topicId}
          projects={list}
          filter={filter}
          from={from}
          starter={starter}
        />
      ) : runId === undefined ? (
        <RadarHome
          topics={topics.data?.topics}
          runs={{
            data: runs.data?.runs,
            isPending: runs.isPending || projects.isPending,
            error: runs.error ?? projects.error,
          }}
          projects={list}
          filter={filter}
          railProject={railProject?.id ?? null}
          onFilter={(next) => {
            void navigate({
              to: '/radar',
              search: next === null ? {} : { project: next },
              replace: true,
            });
          }}
        />
      ) : (
        <ReportPage key={runId} runId={runId} projects={list} filter={filter} />
      )}
      {task === undefined ? null : (
        <RadarTaskDrawer
          key={task}
          taskId={task}
          onClose={() => {
            void navigate({
              to: runId === undefined ? '/radar' : '/radar/runs/$runId',
              ...(runId === undefined ? {} : { params: { runId } }),
              search: filter === null ? {} : { project: filter },
              replace: true,
            });
          }}
        />
      )}
    </>
  );
}
