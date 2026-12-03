import {
  ResearchRunState,
  type ChatId,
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
import { notifications } from '@mantine/notifications';
import { IconDots, IconRadar2 } from '@tabler/icons-react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useAccounts } from '../../daemon/account-queries';
import { DaemonRequestError } from '../../daemon/client';
import type { RecordRef, TracedRecord } from '../../daemon/knowledge-queries';
import { useArchiveRun, useResearchRun } from '../../daemon/radar-queries';
import { useTopicNames } from '../../daemon/radar-topic-queries';
import { ARCHIVE_HINT } from './radar-row-menu';
import { runLabel } from './run-label';
import { ContentWidth } from '../../shell/content-width';
import { HINTED_MENU_WIDTH, MenuItemText } from '../../shell/menu-item-text';
import { EmptyState } from '../../shell/empty-state';
import { PageIntro } from '../../shell/page-intro';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { TitleRow } from '../../shell/title-row';
import { ProvenanceDrawer } from '../knowledge/provenance-drawer';
import { DiscussReport } from './discuss-report';
import { PinnedBarPage } from './pinned-bar-page';
import { useFoldRadarPanel } from './radar-panel-fold';
import { RenameRunModal } from './rename-run-modal';
import { OpenDiscussionContext, ReportDiscussion } from './report-discussion';
import type { DiscussionAbout } from './topic-conversation';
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

/** What the byline says: what the run checks (or checked) against, and on which account. */
function bylineOf(
  run: ResearchRunDto,
  projects: readonly ProjectViewDto[],
  account: string | null,
): string {
  const scope = scopeWords(run, projects);
  const verb =
    run.state === ResearchRunState.Queued
      ? 'Waiting to check against'
      : run.state === ResearchRunState.Running
        ? 'Checking against'
        : 'Checked against';
  return account === null ? `${verb} ${scope}` : `${verb} ${scope} on ${account}`;
}

/** The run's own facts, under the report: when it finished, how long it took, what its findings cite and what it cost. */
function runFacts(run: ResearchRunDto, findings: readonly ResearchFindingDto[]): string {
  const files = new Set(findings.flatMap((f) => f.evidencePaths)).size;
  const cited = [
    run.sourcesRead > 0 ? count(run.sourcesRead, 'source', 'sources') : null,
    files > 0 ? count(files, 'file', 'files') : null,
  ].filter((part): part is string => part !== null);
  return [
    runWhen(run.endedAt ?? run.startedAt),
    took(run),
    cited.length === 0 ? null : `cites ${cited.join(' and ')}`,
    run.tokens === null ? null : tokenWords(run.tokens),
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');
}

function Gone() {
  const navigate = useNavigate();
  return (
    <Container size={ContentWidth.Reading} w="100%">
      <TitleRow title="Report" />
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
        <TitleRow title="Report" />
        <Alert color="red" title="Couldn't load the report">
          {detail.error.message}
        </Alert>
      </Container>
    );
  if (detail.data === undefined || detail.data === null)
    return (
      <Container size={ContentWidth.Reading} w="100%">
        <TitleRow title="Report" />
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
  const [renaming, setRenaming] = useState(false);
  // The discussion docked beside the report; a new object each time, so reopening the same chat shows it again.
  const [discussion, setDiscussion] = useState<{
    readonly chatId: ChatId;
    readonly about: DiscussionAbout;
  } | null>(null);
  // The report gives the discussion the width, as Help Me Draft does the topic form.
  useFoldRadarPanel(discussion !== null);
  const filed = run.state === ResearchRunState.Filed || run.state === ResearchRunState.CutShort;
  // Opening a report that has filed is what "New" in the lists waits for.
  useEffect(() => {
    if (filed) markReportSeen(run.id);
  }, [filed, run.id]);
  const archive = useArchiveRun(run.id);
  const again = useRunAgain(run, (next) => {
    // A topic's run goes back to its page, where the new report is listed; a one-off's goes to its report.
    if (run.topicId !== null)
      void navigate({ to: '/radar/topics/$topicId', params: { topicId: run.topicId } });
    else void navigate({ to: '/radar/runs/$runId', params: { runId: next.id } });
  });
  const working = run.state === ResearchRunState.Queued || run.state === ResearchRunState.Running;
  const failed = run.state === ResearchRunState.Failed;
  const hashed = hash.startsWith('finding-') ? hash : null;
  const openDiscussion = (chatId: ChatId, about: DiscussionAbout): void => {
    setDiscussion({ chatId, about });
  };
  const openTask = (taskId: TaskId): void => {
    void navigate({
      to: '/radar/runs/$runId',
      params: { runId: run.id },
      search: { task: taskId },
    });
  };
  return (
    <OpenDiscussionContext value={openDiscussion}>
      <PinnedBarPage
        aside={{
          title: 'Discussion',
          closeLabel: 'Close Discussion',
          opened: discussion !== null,
          onClose: () => {
            setDiscussion(null);
          },
          content:
            discussion === null ? null : (
              <ReportDiscussion
                chatId={discussion.chatId}
                about={discussion.about}
                projects={projects}
              />
            ),
        }}
      >
        <TitleRow title={runLabel(run, topicNames)} />
        <Stack gap="lg">
          <PageIntro
            description={
              <>
                {bylineOf(
                  run,
                  projects,
                  accountWords(accounts?.find((a) => a.id === run.accountId)?.kind),
                )}
                {run.archivedAt === null ? null : (
                  <>
                    {' · '}
                    <Text span c="dimmed">
                      Archived
                    </Text>
                  </>
                )}
              </>
            }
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
                      <Menu position="bottom-end" withinPortal width={HINTED_MENU_WIDTH}>
                        <Menu.Target>
                          <Tooltip label="More" openDelay={500}>
                            <ActionIcon variant="default" size="input-sm" aria-label="More">
                              <IconDots size={16} stroke={1.5} />
                            </ActionIcon>
                          </Tooltip>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item
                            onClick={() => {
                              setRenaming(true);
                            }}
                          >
                            <MenuItemText
                              label="Rename"
                              hint="Gives the report a name of your own."
                            />
                          </Menu.Item>
                          <Menu.Item onClick={again.start}>
                            <MenuItemText
                              label="Run Again"
                              hint="Checks the same thing now and files a new report."
                            />
                          </Menu.Item>
                          {filed && run.topicId === null ? (
                            <Menu.Item
                              onClick={() => {
                                void navigate({
                                  to: '/radar/topics/new',
                                  search: { from: run.id },
                                });
                              }}
                            >
                              <MenuItemText
                                label="Check This Regularly"
                                hint="Makes a topic from this check, so Radar repeats it on a schedule and reports only what changed."
                              />
                            </Menu.Item>
                          ) : null}
                          {run.topicId !== null ? null : (
                            <Menu.Item
                              disabled={archive.isPending}
                              onClick={() => {
                                archive.mutate(run.archivedAt === null, {
                                  onError: (error) => {
                                    notifications.show({
                                      color: 'red',
                                      title:
                                        run.archivedAt === null
                                          ? 'Couldn’t archive the report'
                                          : 'Couldn’t unarchive the report',
                                      message: error.message,
                                    });
                                  },
                                });
                              }}
                            >
                              {run.archivedAt === null ? (
                                <MenuItemText label="Archive" hint={ARCHIVE_HINT} />
                              ) : (
                                <MenuItemText
                                  label="Unarchive"
                                  hint="Shows it in the rail and Home again."
                                />
                              )}
                            </Menu.Item>
                          )}
                          {run.conversationId === null ? null : (
                            <Menu.Item
                              onClick={() => {
                                setSessionOpen(true);
                              }}
                            >
                              <MenuItemText
                                label="See What It Did"
                                hint="The run's session, read only: what it searched, read and decided."
                              />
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
              discussion={discussion}
              hashed={hashed}
              onOpenTask={openTask}
              onOpenRecord={(record, label) => {
                setTraced({ ...record, label });
              }}
            />
          )}
          {working ? null : (
            <Text fz={12} c="dimmed">
              {runFacts(run, findings)}
            </Text>
          )}
        </Stack>
        {renaming ? (
          <RenameRunModal
            run={run}
            current={runLabel(run, topicNames)}
            onClose={() => {
              setRenaming(false);
            }}
          />
        ) : null}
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
      </PinnedBarPage>
    </OpenDiscussionContext>
  );
}
