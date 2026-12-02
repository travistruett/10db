import type {
  ProjectId,
  ResearchRunId,
  ResearchTopicId,
  TaskId,
  TopicStarterId,
} from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useResearchRuns } from '../../daemon/radar-queries';
import { useResearchTopics } from '../../daemon/radar-topic-queries';
import { useFrameSlots } from '../../shell/frame-slots';
import { useSelectedProject } from '../../shell/selected-project';
import { RadarHome } from './radar-home';
import { RadarPanel } from './radar-panel';
import { RadarPanelFoldContext } from './radar-panel-fold';
import { RadarTaskDrawer } from './radar-task-drawer';
import { ReportPage } from './report-page';
import { TopicRoute } from './topic-route';

export interface RadarViewProps {
  /** The project a new topic's draft starts in; absent uses the rail's. */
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
  /** The draft came from a recommendation for its project. */
  readonly recommended?: 1 | undefined;
  /** Opens New Topic with Help Me Draft docked. */
  readonly help?: 1 | undefined;
}

/** Radar: its panel of reports, and either the home page or one report. */
export function RadarView({
  project,
  task,
  runId,
  topicId,
  from,
  starter,
  recommended,
  help,
}: RadarViewProps) {
  const { projects, project: railProject } = useSelectedProject();
  const runs = useResearchRuns();
  const topics = useResearchTopics();
  const navigate = useNavigate();
  const [panelFolded, setPanelFolded] = useState(false);
  const { closeSheet } = useFrameSlots();
  const list = projects.data ?? [];
  return (
    <RadarPanelFoldContext value={setPanelFolded}>
      {panelFolded ? null : (
        <RadarPanel
          runs={runs.data?.runs ?? []}
          topics={topics.data?.topics ?? []}
          projects={list}
          railProject={railProject?.id ?? null}
          selectedRunId={runId}
          selectedTopicId={topicId === 'new' ? undefined : topicId}
          onPicked={closeSheet}
        />
      )}
      {topicId !== undefined ? (
        <TopicRoute
          // A topic's form state and conversation start belong to it, so another topic mounts afresh.
          key={topicId}
          topicId={topicId}
          projects={list}
          project={project ?? railProject?.id ?? null}
          from={from}
          starter={starter}
          recommended={recommended === 1}
          help={help === 1}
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
          railProject={railProject?.id ?? null}
        />
      ) : (
        <ReportPage key={runId} runId={runId} projects={list} />
      )}
      {task === undefined ? null : (
        <RadarTaskDrawer
          key={task}
          taskId={task}
          onClose={() => {
            void navigate({
              to: runId === undefined ? '/radar' : '/radar/runs/$runId',
              ...(runId === undefined ? {} : { params: { runId } }),
              replace: true,
            });
          }}
        />
      )}
    </RadarPanelFoldContext>
  );
}
