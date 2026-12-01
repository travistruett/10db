import {
  ResearchRunState,
  type ProjectId,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
  type ResearchRunId,
  type TaskId,
} from '@10db/contracts';
import { Alert, Button, Container, Group, Stack, Text } from '@mantine/core';
import { IconRadar2 } from '@tabler/icons-react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useAccounts } from '../../daemon/account-queries';
import { DaemonRequestError } from '../../daemon/client';
import type { RecordRef, TracedRecord } from '../../daemon/knowledge-queries';
import { useResearchRun } from '../../daemon/radar-queries';
import { useTopicNames } from '../../daemon/radar-topic-queries';
import { runLabel } from './run-label';
import { ContentWidth } from '../../shell/content-width';
import { EmptyState } from '../../shell/empty-state';
import { PageIntro } from '../../shell/page-intro';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { fromNow, useNow } from '../../shell/relative';
import { ScopeBadge } from '../../shell/scope-badge';
import { TitleRow } from '../../shell/title-row';
import { ProvenanceDrawer } from '../knowledge/provenance-drawer';
import { DiscussReport } from './discuss-report';
import { ReportBody } from './report-body';
import { ReportFailed } from './report-failed';
import { ReportRunning } from './report-running';
import { RunSessionDrawer } from './run-session-drawer';
import { onlyProject } from './run-scope';
import { markReportSeen } from './seen-reports';
import { useRunAgain } from './use-run-again';
import { accountWords, runWhen, searchWords, took, tokenWords } from './run-words';

const count = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** What the byline says: how long, what it cost, where it ran and what it read; or, before it files, where it stands. */
function bylineOf(
  run: ResearchRunDto,
  findings: readonly ResearchFindingDto[],
  account: string | null,
  now: number,
): string {
  switch (run.state) {
    case ResearchRunState.Queued:
      return 'Waiting to start';
    case ResearchRunState.Running:
      return [`Started ${fromNow(run.startedAt, now)}`, account, searchWords(run.searchMode)]
        .filter((part): part is string => part !== null)
        .join(' · ');
    case ResearchRunState.Filed:
    case ResearchRunState.CutShort:
    case ResearchRunState.Failed: {
      const files = new Set(findings.flatMap((f) => f.evidencePaths)).size;
      const read = [
        run.sourcesRead > 0 ? count(run.sourcesRead, 'source', 'sources') : null,
        files > 0 ? count(files, 'file', 'files') : null,
      ].filter((part): part is string => part !== null);
      return [
        took(run),
        run.tokens === null ? null : tokenWords(run.tokens),
        account,
        read.length === 0 ? null : `read ${read.join(' and ')}`,
      ]
        .filter((part): part is string => part !== null)
        .join(' · ');
    }
  }
}

function Gone() {
  const navigate = useNavigate();
  return (
    <Container size={ContentWidth.Reading} w="100%">
      <TitleRow title="Radar" />
      <EmptyState
        icon={IconRadar2}
        title="This report is gone."
        action={{
          label: 'All Reports',
          onClick: () => {
            void navigate({ to: '/radar' });
          },
        }}
      />
    </Container>
  );
}

/** One report: loaded, then drawn by what state its run is in. */
export function ReportPage({
  runId,
  projects,
  filter,
}: {
  readonly runId: ResearchRunId;
  readonly projects: readonly ProjectViewDto[];
  readonly filter: ProjectId | null;
}): ReactNode {
  const detail = useResearchRun(runId);
  if (detail.isError)
    return detail.error instanceof DaemonRequestError && detail.error.status === 404 ? (
      <Gone />
    ) : (
      <Container size={ContentWidth.Reading} w="100%">
        <TitleRow title="Radar" />
        <Alert color="red" title="Couldn't load the report">
          {detail.error.message}
        </Alert>
      </Container>
    );
  if (detail.data === undefined || detail.data === null)
    return (
      <Container size={ContentWidth.Reading} w="100%">
        <TitleRow title="Radar" />
        <PageLoading shape={PageLoadingShape.Cards} rows={3} label="Loading the report" />
      </Container>
    );
  return (
    <LoadedReport
      run={detail.data.run}
      findings={detail.data.findings}
      projects={projects}
      filter={filter}
    />
  );
}

function LoadedReport({
  run,
  findings,
  projects,
  filter,
}: {
  readonly run: ResearchRunDto;
  readonly findings: readonly ResearchFindingDto[];
  readonly projects: readonly ProjectViewDto[];
  readonly filter: ProjectId | null;
}) {
  const accounts = useAccounts().data;
  const topicNames = useTopicNames();
  const navigate = useNavigate();
  const now = useNow();
  const hash = useLocation({ select: (location) => location.hash });
  const [traced, setTraced] = useState<TracedRecord | RecordRef | null>(null);
  const [sessionOpen, setSessionOpen] = useState(false);
  const filed = run.state === ResearchRunState.Filed || run.state === ResearchRunState.CutShort;
  // Opening a report that has filed is what "New" in the lists waits for.
  useEffect(() => {
    if (filed) markReportSeen(run.id);
  }, [filed, run.id]);
  const search = filter === null ? {} : { project: filter };
  const again = useRunAgain(run, (next) => {
    // A topic's run goes back to its page, where the new report is listed; a one-off's goes to its report.
    if (run.topicId !== null)
      void navigate({ to: '/radar/topics/$topicId', params: { topicId: run.topicId }, search });
    else void navigate({ to: '/radar/runs/$runId', params: { runId: next.id }, search });
  });
  const account = accountWords(accounts?.find((a) => a.id === run.accountId)?.kind);
  const one = onlyProject(run, projects);
  const working = run.state === ResearchRunState.Queued || run.state === ResearchRunState.Running;
  const failed = run.state === ResearchRunState.Failed;
  const hashed = hash.startsWith('finding-') ? hash : null;
  const openTask = (taskId: TaskId): void => {
    void navigate({
      to: '/radar/runs/$runId',
      params: { runId: run.id },
      search: { ...search, task: taskId },
    });
  };
  return (
    <Container size={ContentWidth.Reading} w="100%">
      <TitleRow
        title={runLabel(run, topicNames)}
        meta={
          <Group gap="xs" wrap="nowrap">
            {one === null ? null : <ScopeBadge name={one.name} projectId={one.id} />}
            <Text span fz={12} c="dimmed">
              {runWhen(run.startedAt)}
            </Text>
          </Group>
        }
      />
      <Stack gap="lg">
        <PageIntro
          description={bylineOf(run, findings, account, now)}
          actions={
            <Group gap="xs" wrap="nowrap">
              {again.error === null ? null : (
                <Text size="xs" c="red" role="alert">
                  {again.error}
                </Text>
              )}
              {(working || failed) && run.conversationId !== null ? (
                <Button
                  variant="default"
                  onClick={() => {
                    setSessionOpen(true);
                  }}
                >
                  Open Session
                </Button>
              ) : null}
              {working ? null : (
                <Button
                  variant={failed ? 'filled' : 'default'}
                  loading={again.pending}
                  onClick={again.start}
                >
                  Run Again
                </Button>
              )}
              {filed ? <DiscussReport run={run} projects={projects} /> : null}
              {filed && run.topicId === null ? (
                <Button
                  variant="default"
                  onClick={() => {
                    void navigate({
                      to: '/radar/topics/new',
                      search: { ...search, from: run.id },
                    });
                  }}
                >
                  Track This
                </Button>
              ) : null}
            </Group>
          }
        />
        {working ? (
          <ReportRunning run={run} queuedReason={null} />
        ) : failed ? (
          <ReportFailed run={run} />
        ) : (
          <ReportBody
            run={run}
            findings={findings}
            projects={projects}
            hashed={hashed}
            onOpenTask={openTask}
            onOpenRecord={(record, label) => {
              setTraced({ ...record, label });
            }}
          />
        )}
      </Stack>
      <RunSessionDrawer
        run={run}
        opened={sessionOpen}
        onClose={() => {
          setSessionOpen(false);
        }}
      />
      <ProvenanceDrawer
        record={traced}
        onTrace={setTraced}
        onClose={() => {
          setTraced(null);
        }}
        actions={() => null}
      />
    </Container>
  );
}
