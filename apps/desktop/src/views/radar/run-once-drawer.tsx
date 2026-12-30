import {
  ResearchRunState,
  type ProjectViewDto,
  type ResearchRunId,
  type TaskId,
} from '@10db/contracts';
import { Alert, Stack } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import type { RecordRef, TracedRecord } from '../../daemon/knowledge-queries';
import { useResearchRun } from '../../daemon/radar-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { ProvenanceDrawer } from '../knowledge/provenance-drawer';
import { ReportBody } from './report-body';
import { ReportFailed } from './report-failed';
import { ReportRunning } from './report-running';

/**
 * A draft's Run Once Now report, in a drawer so the draft stays where it is. It shows the run working, then
 * the report as the report page does.
 */
export function RunOnceDrawer({
  runId,
  projects,
  onClose,
}: {
  readonly runId: ResearchRunId | null;
  readonly projects: readonly ProjectViewDto[];
  readonly onClose: () => void;
}) {
  const detail = useResearchRun(runId);
  const navigate = useNavigate();
  const [traced, setTraced] = useState<TracedRecord | RecordRef | null>(null);
  const data = detail.data;
  const openTask = (taskId: TaskId): void => {
    if (runId === null) return;
    void navigate({ to: '/radar/runs/$runId', params: { runId }, search: { task: taskId } });
  };
  return (
    <>
      <SurfaceDrawer
        opened={runId !== null}
        onClose={onClose}
        label="First run"
        closeLabel="Close Report"
        widthPx={640}
        title="First run"
        // The report is read beside the form it tries out, and only another run brings it back here.
        closeOnClickOutside={false}
      >
        <Stack gap="lg" p="md">
          {detail.isError ? (
            <Alert color="red" title="Couldn't load the report">
              {detail.error.message}
            </Alert>
          ) : data === undefined || data === null ? (
            <PageLoading shape={PageLoadingShape.Cards} rows={2} label="Loading the report" />
          ) : data.run.state === ResearchRunState.Queued ||
            data.run.state === ResearchRunState.Running ? (
            <ReportRunning run={data.run} />
          ) : data.run.state === ResearchRunState.Failed ? (
            <ReportFailed run={data.run} />
          ) : (
            <ReportBody
              run={data.run}
              findings={data.findings}
              projects={projects}
              hashed={null}
              onOpenTask={openTask}
              onOpenRecord={(record, label) => {
                setTraced({ ...record, label });
              }}
            />
          )}
        </Stack>
      </SurfaceDrawer>
      <ProvenanceDrawer
        record={traced}
        onTrace={setTraced}
        onClose={() => {
          setTraced(null);
        }}
        actions={() => null}
      />
    </>
  );
}
