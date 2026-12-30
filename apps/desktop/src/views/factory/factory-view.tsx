import type { ProjectId } from '@10db/contracts';
import { Alert, Stack, Text } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useRef } from 'react';
import { PageIntro, PageTabs, type PageTab } from '../../shell/page-intro';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { ProjectFilter } from '../../shell/project-filter';
import { useSelectedProject } from '../../shell/selected-project';
import { TitleRow } from '../../shell/title-row';
import { ActivityButton } from './activity-drawer';
import { AdmissionNote } from './admission-note';
import { BenchmarkSyncNote } from './benchmark-sync-note';
import { FactoryOverview } from './factory-overview';
import { MetricsPage } from './metrics-page';

/** What Factory shows: what runs now across projects, or how one project's work has gone. */
export const FactoryMode = { Live: 'live', Metrics: 'metrics' } as const;
export type FactoryMode = (typeof FactoryMode)[keyof typeof FactoryMode];

const FACTORY_TABS: readonly PageTab<FactoryMode>[] = [
  { value: FactoryMode.Live, label: 'Live' },
  { value: FactoryMode.Metrics, label: 'Metrics' },
];

/**
 * Factory: where work stands across projects (what needs the builder, then each project's bar, goals and
 * work); or, under Metrics, how one project's work has gone. Narrowed by the view's own project filter.
 */
export function FactoryView() {
  const { projects, project: railProject } = useSelectedProject();
  const { project: filter, view, task } = useSearch({ from: '/factory' });
  const navigate = useNavigate({ from: '/factory' });
  const all = projects.data ?? [];
  const shown = filter === undefined ? all : all.filter((p) => p.id === filter);
  const mode = view ?? FactoryMode.Live;
  // Metrics is one project's: across several, rigors and teams would mix in one figure.
  const only = shown.length === 1 ? shown[0] : undefined;
  // The project Metrics chose by itself, so going back to Live shows every project again.
  const metricsChose = useRef<ProjectId | null>(null);

  function go(next: { project?: ProjectId | null; view?: FactoryMode }): void {
    void navigate({
      search: (prev) => {
        const project = next.project === undefined ? prev.project : (next.project ?? undefined);
        const shownView = next.view ?? prev.view;
        return {
          ...(project === undefined ? {} : { project }),
          ...(shownView === undefined || shownView === FactoryMode.Live ? {} : { view: shownView }),
        };
      },
    });
  }

  return (
    <Stack>
      <TitleRow title="Factory" meta={<BenchmarkSyncNote />} actions={<AdmissionNote />} />
      <PageIntro
        tabs={
          <PageTabs
            label="Factory view"
            tabs={FACTORY_TABS}
            value={mode}
            onChange={(value) => {
              // Metrics is one project's: with every project shown, it opens on the rail's.
              if (value === FactoryMode.Metrics) {
                metricsChose.current = filter === undefined ? (railProject?.id ?? null) : null;
                go({ view: FactoryMode.Metrics, project: filter ?? railProject?.id ?? null });
              } else {
                const chosen = metricsChose.current;
                metricsChose.current = null;
                go({
                  view: FactoryMode.Live,
                  ...(chosen !== null && chosen === filter ? { project: null } : {}),
                });
              }
            }}
          />
        }
        actions={
          <>
            {/* Activity lists what the filter shows, so picking another project leaves it open. */}
            <div data-keeps-drawer style={{ display: 'contents' }}>
              <ProjectFilter
                projects={all}
                value={filter ?? null}
                onChange={(project) => {
                  go({ project });
                }}
              />
            </div>
            <ActivityButton project={filter ?? null} />
          </>
        }
      />
      {projects.isError ? (
        <Alert color="red" title="Couldn't load the projects">
          {projects.error.message}
        </Alert>
      ) : null}
      {mode === FactoryMode.Metrics ? (
        only === undefined ? (
          <Text size="sm" c="dimmed">
            Choose a project to see how its work has gone.
          </Text>
        ) : (
          // A switch of project starts at its own figures, with no list of the last one's open.
          <MetricsPage key={only.id} projectId={only.id} openTaskId={task} />
        )
      ) : projects.data !== undefined ? (
        <FactoryOverview projects={all} filter={filter ?? null} openTaskId={task} />
      ) : projects.isPending ? (
        // With no projects read, every run would look closed and the page would say nothing runs.
        <PageLoading shape={PageLoadingShape.List} rows={4} label="Loading the runs" />
      ) : null}
    </Stack>
  );
}
