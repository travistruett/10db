import {
  AreaRole,
  PassState,
  passHoldsTasks,
  type AppAnswer,
  type InboxItemDto,
  type PageRow,
  type PassAbandonedDto,
  type PassJoinRequest,
  type PassDto,
  type PassOpenRequest,
  type PassStartDto,
  type PassViewDto,
  type ProjectViewDto,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { ActionIcon, Button, Paper, Stack, Text, Tooltip } from '@mantine/core';
import { IconSettings } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { closePreview, previewShownFor } from '../../desktop/preview';
import { tryItTasks } from '../board/try-it-tasks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  useAbandonPass,
  useAddPages,
  useRetryPassCopy,
  useGoalPassPages,
  useLivePass,
  useOpenPass,
  usePassStart,
  useWorkbenchSetup,
} from '../../daemon/pass-queries';
import { queryKeys, useInbox, usePatchProject, useTasks } from '../../daemon/queries';
import { PageIntro } from '../../shell/page-intro';
import { ScopeBadge } from '../../shell/scope-badge';
import { TitleRow } from '../../shell/title-row';
import { SettingsSectionKey } from '../settings/sections';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { useNow } from '../../shell/relative';
import { useSelectedProject } from '../../shell/selected-project';
import { AppProblems } from './app-problems';
import { AbandonModal } from './abandon-modal';
import { AddPageModal } from './add-page-modal';
import { ClosePassModal } from './close-pass-modal';
import { ClosedPassLine, DiscardedPassLines } from './closed-pass-line';
import { CopyProgress } from './copy-progress';
import { copyBeforeReady } from './copy-state';
import { HeaderNotices } from './header-notices';
import { PassHeader } from './pass-header';
import { PassWorkspace } from './pass-workspace';
import { queueRows } from './queue-rows';
import type { PassWorkspaceProps } from './pass-workspace-props';
import { WorkbenchSetup } from './setup/workbench-setup';
import { WorkbenchSetupModal } from './setup/setup-modal';
import { newPagesOf } from './setup/setup-rules';
import { WorkItOut } from '../onboarding/work-it-out';
import { LineGrid } from '../../shell/line-grid';
import { appNeedsSetup, WorkItOutLine } from '../onboarding/work-it-out-line';
import { HeldNoteAsk, OpenTheApp } from './open-app';
import { RunningApps } from '../../shell/running-apps';
import { StartPass } from './start-pass';
import { SetupCard } from './setup-card';
import { useAppStatuses, useOnboarding } from '../../daemon/onboarding-queries';
import type { WorkbenchSearch } from './workbench-search';

/**
 * The start page's header, the same while it loads, when it fails and once drawn. Its settings icon
 * opens Settings › App Preview: where the app runs and how its pictures are taken.
 */
function StartPageHeader({
  project,
  app,
  problems,
}: {
  /** The project's name, which the icons-only rail does not show. */ readonly project?: string;
  /** Draws Preview the App; given only where the project's start page is. */
  readonly app?: ProjectViewDto;
  /** What is wrong with the project's app; given with `app`. */
  readonly problems?: ReactNode;
}) {
  return (
    <>
      <TitleRow
        title="UI Workbench"
        {...(project === undefined ? {} : { meta: <ScopeBadge name={project} /> })}
      />
      <PageIntro
        description="Tick the pages to work through with the agents, live."
        actions={
          <>
            {problems}
            {app === undefined ? null : (
              <>
                <RunningApps />
                <OpenTheApp project={app} />
              </>
            )}
            <Tooltip label="App Preview Settings" withArrow>
              <ActionIcon
                variant="default"
                size={30}
                aria-label="App Preview Settings"
                renderRoot={(props) => (
                  <Link
                    {...props}
                    to="/settings/$section"
                    params={{ section: SettingsSectionKey.PagesAndPictures }}
                  />
                )}
              >
                <IconSettings size={16} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          </>
        }
      />
    </>
  );
}

/** What the Workbench asks of the daemon; each answers once its route has. */
export interface WorkbenchActions {
  /** Opens a pass: `POST /projects/:projectId/passes`. */
  readonly start: (request: PassOpenRequest) => Promise<unknown>;
  /** Adds pages to the open pass: `POST /passes/:passId/pages`. */
  readonly addPages: (request: PassJoinRequest) => Promise<unknown>;
  readonly abandon: () => Promise<PassAbandonedDto>;
  /** Goes on with the pass's copy from where it stopped: `POST /passes/:passId/copy/retry`. */
  readonly retryCopy: (answer?: AppAnswer) => Promise<unknown>;
  /** Turns Allow Localhost on for the project: `PATCH /projects/:projectId`. */
  readonly allowLocalhost: () => Promise<unknown>;
  /** Reads the repository for pages again: `POST /projects/:projectId/workbench-setup`. */
  readonly findPages: () => Promise<unknown>;
}

export interface WorkbenchScreenProps {
  readonly project: ProjectViewDto;
  /** The project's live pass; null with none, undefined until read. */
  readonly live: PassViewDto | null | undefined;
  /** What Start Pass says; undefined until read. */
  readonly start: PassStartDto | undefined;
  readonly tasks: readonly TaskDto[];
  /** The open Inbox items. */
  readonly inbox: readonly InboxItemDto[];
  readonly search: WorkbenchSearch;
  /** The pages the repository has that the project lacks and the builder has not left out. */
  readonly newPages: readonly PageRow[];
  /** The pages a `goal` link's tasks committed in, which the picker starts ticked. */
  readonly goalPages: readonly string[];
  /** Now, in epoch milliseconds. */
  readonly now: number;
  /** Selects a page of the pass; the view's address holds the selection. */
  readonly onSelect: (taskId: TaskId) => void;
  /** Draws the pass's queue and the selected page's thread. */
  readonly renderWorkspace: (props: PassWorkspaceProps) => ReactNode;
  readonly actions: WorkbenchActions;
}

/** Which dialog the screen holds open. */
type Dialog = 'setup' | 'add-page' | 'close' | 'abandon' | null;

/**
 * The pass whose close finished between two reads of the live pass: it was closing or closed, and now
 * no pass is live or it has settled. Null for anything else, an Abandon among them.
 */
function closeFinished(before: PassDto | null, after: PassDto | null): PassDto | null {
  if (before === null) return null;
  if (before.state !== PassState.Closing && before.state !== PassState.Closed) return null;
  if (after === null || (after.id === before.id && after.state === PassState.Settled))
    return before;
  return null;
}

/**
 * The Workbench (spec §4) for one project: why a pass needs a page area when it has none, the picker
 * while no pass is open, else the pass's header over its workspace.
 */
export function WorkbenchScreen(props: WorkbenchScreenProps) {
  const navigate = useNavigate();
  // The checklist follows the address, above whichever state the Workbench is in: a notification, a card or the
  // start page's line opens it, whether or not a pass is open; its own close takes it out of the address.
  return (
    <>
      {props.search.workItOut === true ? (
        <Paper withBorder radius="md" p="md" mb="md" aria-label="App Setup">
          <WorkItOut
            projectId={props.project.id}
            place="workbench"
            onHide={() => {
              void navigate({
                to: '/workbench',
                search: (prev) => {
                  const { workItOut: _shown, ...rest } = prev;
                  return rest;
                },
              });
            }}
          />
        </Paper>
      ) : null}
      <WorkbenchBody {...props} />
    </>
  );
}

function WorkbenchBody(props: WorkbenchScreenProps) {
  const { project, live, start, tasks, inbox, search, goalPages, now, newPages } = props;
  const { onSelect, renderWorkspace, actions } = props;
  const [dialog, setDialog] = useState<Dialog>(null);
  // The live pass last read, and the one whose close finished while it was on screen, which the picker
  // confirms in a line until another pass opens.
  const [lastPass, setLastPass] = useState<PassDto | null>(null);
  const [closed, setClosed] = useState<PassDto | null>(null);
  // What the last Discard Pass left behind, said above the picker: the dialog goes with the pass.
  const [discarded, setDiscarded] = useState<PassAbandonedDto | null>(null);
  const current = live?.pass ?? null;
  if (live !== undefined && (current?.id !== lastPass?.id || current?.state !== lastPass?.state)) {
    setLastPass(current);
    setClosed(closeFinished(lastPass, current) ?? (current === null ? closed : null));
    if (current !== null && current.id !== lastPass?.id) setDiscarded(null);
  }
  // Scan for Pages: the button that opened the setup, which gets focus back when it closes. A click does not
  // focus a button in WebKit, so Mantine's own return would land on the page.
  const scanOpener = useRef<HTMLElement | null>(null);
  const closeDialog = () => {
    setDialog(null);
  };
  const abandon = async () => {
    const answer = await actions.abandon();
    setDiscarded(answer);
  };
  const closeSetup = () => {
    setDialog(null);
    scanOpener.current?.focus();
  };
  const opening = useMutation({
    mutationFn: (request: PassOpenRequest) => actions.start(request),
  });
  const statuses = useAppStatuses();
  const status = statuses.data?.find((item) => item.projectId === project.id);
  const setupRun = useOnboarding(project.id).data ?? null;
  const hasPages = project.areas.some((area) => area.role === AreaRole.Page);
  const loading = <PageLoading shape={PageLoadingShape.List} label="Loading the pages" />;
  // A pass already open, a task's pass of one among them, is shown even where the project names no page.
  const holding = live != null && passHoldsTasks(live.pass.state);
  if (!hasPages && !holding)
    return (
      <Stack gap="md">
        <LineGrid>
          <WorkItOutLine projectId={project.id} open={search.workItOut === true} />
        </LineGrid>
        <WorkbenchSetup project={project} />
      </Stack>
    );
  // The header is known before the data, so it draws while the pass is read.
  if (live === undefined)
    return (
      <Stack gap="md">
        <StartPageHeader project={project.name} />
        {loading}
      </Stack>
    );
  // A missing status can delay Start, never access to a pass the builder already has.
  if (!holding && status === undefined)
    return (
      <Stack gap="md" align="flex-start">
        <StartPageHeader project={project.name} />
        {statuses.isFetching || statuses.isPending ? (
          loading
        ) : (
          <>
            <Text role="alert">
              {statuses.error?.message ?? "Couldn't read app setup for this project."}
            </Text>
            <Button variant="default" onClick={() => void statuses.refetch()}>
              Try Again
            </Button>
          </>
        )}
      </Stack>
    );
  // A pass whose copy is not ready yet is the start page's progress card, in place of the lists.
  if (holding && live.pass.state === PassState.Open && copyBeforeReady(live.pass.copy))
    return (
      <Stack gap="md">
        <StartPageHeader project={project.name} />
        <CopyProgress
          project={project}
          pass={live.pass}
          wait={live.copyWait}
          setupAction={live.copySetupAction}
          onRetry={actions.retryCopy}
          onAllowLocalhost={actions.allowLocalhost}
          onDiscard={() => {
            setDialog('abandon');
          }}
        />
        {dialog === 'abandon' ? (
          <AbandonModal
            view={live}
            inbox={inbox}
            now={now}
            onClose={closeDialog}
            abandon={abandon}
          />
        ) : null}
      </Stack>
    );
  // Until the app is set up the start page is its setup and nothing else: no pass can start, so the pages wait. Once
  // a setup has run, its checklist shows in full; before that, the card that starts it.
  if (!holding && status !== undefined && appNeedsSetup(status))
    return (
      <>
        <TitleRow title="UI Workbench" meta={<ScopeBadge name={project.name} />} />
        {search.workItOut === true ? null : setupRun === null ? (
          <SetupCard project={project} />
        ) : (
          <Paper withBorder radius="md" p="md" aria-label="App Setup">
            <WorkItOut projectId={project.id} place="workbench" />
          </Paper>
        )}
      </>
    );
  // A pass that has closed and not settled is one line above the picker: the next pass may stack on it.
  if (live === null || !passHoldsTasks(live.pass.state))
    return (
      <Stack gap="md">
        <StartPageHeader
          project={project.name}
          app={project}
          problems={
            <AppProblems project={project} start={start} setupOpen={search.workItOut === true} />
          }
        />
        <HeldNoteAsk project={project} />
        <WorkbenchSetupModal project={project} opened={dialog === 'setup'} onClose={closeSetup} />
        {discarded === null ? null : (
          <DiscardedPassLines
            discarded={discarded}
            onClose={() => {
              setDiscarded(null);
            }}
          />
        )}
        {closed === null ? null : (
          <Text size="sm" role="status">
            {`${closed.name} finished; its work is on ${closed.returnBranch}.`}
          </Text>
        )}
        {live === null ? null : (
          <>
            <ClosedPassLine view={live} />
            <HeaderNotices view={live} inbox={inbox} />
          </>
        )}
        {start === undefined ? (
          loading
        ) : (
          <StartPass
            // Pages a goal's link names arrive after the view; the picker starts again ticked with them.
            key={goalPages.join('\n')}
            project={project}
            start={start}
            tasks={tasks}
            initial={{ pages: goalPages, taskIds: search.tasks ?? [] }}
            goalId={search.goal ?? null}
            now={now}
            onStart={(request) => {
              opening.mutate(request);
            }}
            starting={opening.isPending}
            error={opening.error?.message ?? null}
            setUp={{
              newPages,
              onScan: (opener) => {
                scanOpener.current = opener;
                void actions.findPages();
                setDialog('setup');
              },
            }}
          />
        )}
      </Stack>
    );
  return (
    // The open pass takes the height the shell leaves, so the queue and the page run to its foot.
    <Stack gap="sm" style={{ flex: 1, minHeight: 0 }}>
      <PassHeader
        project={project}
        view={live}
        inbox={inbox}
        now={now}
        onClose={() => {
          setDialog('close');
        }}
        onAbandon={() => {
          setDialog('abandon');
        }}
        onRetryCopy={actions.retryCopy}
      />
      <HeaderNotices view={live} inbox={inbox} />
      <HeldNoteAsk project={project} />
      {renderWorkspace({
        view: live,
        inbox,
        project,
        selected: search.task ?? null,
        onSelect,
        onAddPage: () => {
          setDialog('add-page');
        },
        passActions: {
          onClose: () => {
            setDialog('close');
          },
          onAbandon: () => {
            setDialog('abandon');
          },
        },
      })}
      {dialog === 'add-page' ? (
        <AddPageModal
          project={project}
          view={live}
          start={start}
          tasks={tasks}
          now={now}
          onClose={closeDialog}
          add={actions.addPages}
        />
      ) : null}
      {dialog === 'close' ? <ClosePassModal view={live} onClose={closeDialog} /> : null}
      {dialog === 'abandon' ? (
        <AbandonModal view={live} inbox={inbox} now={now} onClose={closeDialog} abandon={abandon} />
      ) : null}
    </Stack>
  );
}

/** The header's minutes and the timing hint move once a minute; half that keeps them on time. */
const CLOCK_TICK_MS = 30_000;

/** Thrown for a pass action asked of a project with no pass open. */
class NoPassOpenError extends Error {
  override readonly name = 'NoPassOpenError';
}

function ProjectWorkbench({ project }: { readonly project: ProjectViewDto }) {
  const search = useSearch({ from: '/workbench' });
  const navigate = useNavigate();
  const hasPages = project.areas.some((area) => area.role === AreaRole.Page);
  const live = useLivePass(project.id);
  const start = usePassStart(project.id, hasPages);
  const tasks = useTasks(project.id).data ?? [];
  const inboxRead = useInbox();
  const inbox = inboxRead.data ?? [];
  const goalPages = useGoalPassPages(search.goal ?? null).data?.pages ?? [];
  const now = useNow(CLOCK_TICK_MS);
  const opening = useOpenPass(project.id);
  // The setup is offered only above the list, so it is read only while no pass is open.
  const noPassOpen =
    live.data === null || (live.data !== undefined && !passHoldsTasks(live.data.pass.state));
  const setup = useWorkbenchSetup(project.id, hasPages && noPassOpen);
  // The Preview shows the pass's pages: once that pass ends (discarded, closed), its window goes too.
  const heldPass =
    live.data === undefined
      ? undefined
      : live.data !== null && passHoldsTasks(live.data.pass.state)
        ? live.data.pass.id
        : null;
  const shownPass = useRef<PassViewDto['pass']['id'] | null>(null);
  useEffect(() => {
    if (heldPass === undefined) return;
    const was = shownPass.current;
    shownPass.current = heldPass;
    if (was === null || was === heldPass) return;
    // Only a window the pass opened goes with it, not one showing a Board task's Try It or the scratch app.
    const shown = previewShownFor(project.id);
    if (shown !== undefined && shown !== null && !tryItTasks.has(shown))
      void closePreview(project.id).catch(() => undefined);
  }, [heldPass, project.id]);
  const adding = useAddPages();
  const abandoning = useAbandonPass();
  const retrying = useRetryPassCopy();
  const patching = usePatchProject(project.id);
  const queryClient = useQueryClient();
  const passId = (): PassViewDto['pass']['id'] => {
    const view = live.data;
    if (view === null || view === undefined)
      throw new NoPassOpenError(`${project.name} has no pages open`);
    return view.pass.id;
  };
  // With no page of the pass in the address, the queue's first page is shown; it goes into the address
  // in place, so a queue that reorders on live data never swaps the page (and its composer) under the
  // builder, and only the page on screen is marked opened.
  const view = live.data;
  const named = view?.pages.some((page) => page.taskId === search.task) ?? false;
  // The queue ranks a page by its Inbox items too, so the pin waits while the Inbox is first read; a
  // failed read pins with none, rather than leave the page to follow the queue.
  const pin =
    view == null ||
    !passHoldsTasks(view.pass.state) ||
    copyBeforeReady(view.pass.copy) ||
    named ||
    inboxRead.isPending
      ? null
      : (queueRows(view, inbox, now)[0]?.page.taskId ?? null);
  useEffect(() => {
    if (pin !== null) void navigate({ to: '/workbench', search: { task: pin }, replace: true });
  }, [pin, navigate]);
  const actions: WorkbenchActions = {
    start: (request) => opening.mutateAsync(request),
    addPages: (request) => adding.mutateAsync({ passId: passId(), request }),
    abandon: () => abandoning.mutateAsync(passId()),
    retryCopy: (answer) =>
      retrying.mutateAsync({ passId: passId(), ...(answer === undefined ? {} : { answer }) }),
    allowLocalhost: () => patching.mutateAsync({ sandboxLoopback: true }),
    findPages: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.workbenchSetup(project.id) }),
  };
  // A read that failed with nothing read before says why; a refetch that fails keeps what was read, so
  // a daemon blip never takes the pass, and its drafts, off the screen. The picker needs what Start Pass
  // says, an open pass does not.
  const failed =
    (live.data === undefined ? live.error : null) ??
    (live.data !== undefined &&
    (live.data === null || !passHoldsTasks(live.data.pass.state)) &&
    hasPages &&
    start.data === undefined
      ? start.error
      : null);
  if (failed !== null)
    return (
      <Stack gap="md">
        <StartPageHeader project={project.name} />
        <Text size="sm" c="red">{`The UI Workbench could not be read: ${failed.message}`}</Text>
      </Stack>
    );
  return (
    <WorkbenchScreen
      project={project}
      live={live.data}
      start={start.data}
      tasks={tasks}
      inbox={inbox}
      search={search}
      goalPages={goalPages}
      newPages={setup.data === undefined ? [] : newPagesOf(setup.data, project.leftOutPages)}
      now={now}
      onSelect={(task) => {
        void navigate({ to: '/workbench', search: { task } });
      }}
      renderWorkspace={(props) => <PassWorkspace {...props} />}
      actions={actions}
    />
  );
}

/** The Workbench route (spec §4): work through pages with the agents, live in Your folder. */
export function WorkbenchView() {
  const { project } = useSelectedProject();
  if (project === null)
    return (
      <Stack gap="md">
        <StartPageHeader />
      </Stack>
    );
  return <ProjectWorkbench key={project.id} project={project} />;
}
