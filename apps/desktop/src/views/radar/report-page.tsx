import {
  ResearchRunState,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
  type ResearchRunId,
  type TaskId,
} from '@10db/contracts';
import {
  ActionIcon,
  Alert,
  Button,
  Container,
  Group,
  Menu,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconDots, IconRadar2 } from '@tabler/icons-react';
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
import { accountWords, runWhen, took, tokenWords } from './run-words';

const count = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** "10db", "3 projects" or "all projects": what the run checked against. */
function scopeWords(run: ResearchRunDto, projects: readonly ProjectViewDto[]): string {
  if (run.allProjects) return 'all projects';
  const one = onlyProject(run, projects);
  if (one !== null) return one.name;
  return count(run.projectIds.length, 'project', 'projects');
}

/**
 * What the byline says: what the run checks against and on which account and, once it stops, when, how long,
 * what it read and what it cost. The working line under it says what it is doing now, so a running byline says nothing more.
 */
function bylineOf(
  run: ResearchRunDto,
  findings: readonly ResearchFindingDto[],
  projects: readonly ProjectViewDto[],
  account: string | null,
): string {
  const scope = scopeWords(run, projects);
  const on = account === null ? null : `on ${account}`;
  switch (run.state) {
    case ResearchRunState.Queued:
      return [`Waiting to check against ${scope}`, on].filter((p) => p !== null).join(' · ');
    case ResearchRunState.Running:
      return [`Checking against ${scope}`, on].filter((p) => p !== null).join(' · ');
    case ResearchRunState.Filed:
    case ResearchRunState.CutShort:
    case ResearchRunState.Failed: {
      const files = new Set(findings.flatMap((f) => f.evidencePaths)).size;
      const read = [
        run.sourcesRead > 0 ? count(run.sourcesRead, 'source', 'sources') : null,
        files > 0 ? count(files, 'file', 'files') : null,
      ].filter((part): part is string => part !== null);
      return [
        `Checked against ${scope}`,
        on,
        runWhen(run.endedAt ?? run.startedAt),
        took(run),
        read.length === 0 ? null : `read ${read.join(' and ')}`,
        run.tokens === null ? null : tokenWords(run.tokens),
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
}: {
  readonly runId: ResearchRunId;
  readonly projects: readonly ProjectViewDto[];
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
  return <LoadedReport run={detail.data.run} findings={detail.data.findings} projects={projects} />;
}

function LoadedReport({
  run,
  findings,
  projects,
}: {
  readonly run: ResearchRunDto;
  readonly findings: readonly ResearchFindingDto[];
  readonly projects: readonly ProjectViewDto[];
}) {
  const accounts = useAccounts().data;
  const topicNames = useTopicNames();
  const navigate = useNavigate();
  const hash = useLocation({ select: (location) => location.hash });
  const [traced, setTraced] = useState<TracedRecord | RecordRef | null>(null);
  const [sessionOpen, setSessionOpen] = useState(false);
  const filed = run.state === ResearchRunState.Filed || run.state === ResearchRunState.CutShort;
  // Opening a report that has filed is what "New" in the lists waits for.
  useEffect(() => {
    if (filed) markReportSeen(run.id);
  }, [filed, run.id]);
  const again = useRunAgain(run, (next) => {
    // A topic's run goes back to its page, where the new report is listed; a one-off's goes to its report.
    if (run.topicId !== null)
      void navigate({ to: '/radar/topics/$topicId', params: { topicId: run.topicId } });
    else void navigate({ to: '/radar/runs/$runId', params: { runId: next.id } });
  });
  const working = run.state === ResearchRunState.Queued || run.state === ResearchRunState.Running;
  const failed = run.state === ResearchRunState.Failed;
  const hashed = hash.startsWith('finding-') ? hash : null;
  const openTask = (taskId: TaskId): void => {
    void navigate({
      to: '/radar/runs/$runId',
      params: { runId: run.id },
      search: { task: taskId },
    });
  };
  return (
    <Container size={ContentWidth.Reading} w="100%">
      <TitleRow title={runLabel(run, topicNames)} />
      <Stack gap="lg">
        <PageIntro
          description={bylineOf(
            run,
            findings,
            projects,
            accountWords(accounts?.find((a) => a.id === run.accountId)?.kind),
          )}
          actions={
            working ? undefined : (
              <Group gap="xs" wrap="nowrap">
                {again.error === null ? null : (
                  <Text size="xs" c="red" role="alert">
                    {again.error}
                  </Text>
                )}
                {failed ? (
                  <>
                    {run.conversationId === null ? null : (
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => {
                          setSessionOpen(true);
                        }}
                      >
                        See What It Did
                      </Button>
                    )}
                    <Button size="sm" loading={again.pending} onClick={again.start}>
                      Run Again
                    </Button>
                  </>
                ) : (
                  <>
                    {filed ? <DiscussReport run={run} projects={projects} /> : null}
                    <Menu position="bottom-end" withinPortal>
                      <Menu.Target>
                        <Tooltip label="More" openDelay={500}>
                          <ActionIcon variant="default" size="input-sm" aria-label="More">
                            <IconDots size={16} stroke={1.5} />
                          </ActionIcon>
                        </Tooltip>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item onClick={again.start}>Run Again</Menu.Item>
                        {filed && run.topicId === null ? (
                          <Menu.Item
                            onClick={() => {
                              void navigate({
                                to: '/radar/topics/new',
                                search: { from: run.id },
                              });
                            }}
                          >
                            Track This as a Topic
                          </Menu.Item>
                        ) : null}
                        {run.conversationId === null ? null : (
                          <Menu.Item
                            onClick={() => {
                              setSessionOpen(true);
                            }}
                          >
                            See What It Did
                          </Menu.Item>
                        )}
                      </Menu.Dropdown>
                    </Menu>
                  </>
                )}
              </Group>
            )
          }
        />
        {working ? (
          <ReportRunning
            run={run}
            queuedReason={null}
            onWatch={() => {
              setSessionOpen(true);
            }}
          />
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
