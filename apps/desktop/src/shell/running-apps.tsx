import { AppTargetKind, StopRefusal, type RunningApp } from '@10db/contracts';
import { Box, Button, Divider, Group, Popover, Progress, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import { Fragment, useState } from 'react';
import { useRunningApps, useStopApp } from '../daemon/app-runtime-queries';
import { ProjectTile } from './project-tile';
import { useSelectedProject } from './selected-project';

const GB = 1_000_000_000;

const gigabytes = (bytes: number): string => {
  const value = bytes / GB;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

/** Why an app has no Stop, in the builder's words. */
const WHY_NOT: Record<StopRefusal, string> = {
  [StopRefusal.Pass]: 'Stops when you end its pass',
  [StopRefusal.Preview]: 'A Preview is showing it',
  [StopRefusal.LiveRun]: "A task's run is using it",
  [StopRefusal.Leased]: 'Something is using it now',
  [StopRefusal.Share]: 'A review link is showing it',
};

function idleText(idleMs: number): string {
  const minutes = Math.floor(idleMs / 60_000);
  return minutes < 1 ? 'In use now' : `Idle ${String(minutes)} min`;
}

/** Where an app's Open goes: its task on the Board, else its own project's Workbench; null when that is on screen. */
function useOpenApp({ target, projectId }: RunningApp): (() => void) | null {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { task } = useSearch({ strict: false });
  const { project, select } = useSelectedProject();
  if (target.kind === AppTargetKind.Task) {
    if (pathname === '/board' && task === target.taskId) return null;
    return () => {
      select(projectId);
      void navigate({ to: '/board', search: { task: target.taskId } });
    };
  }
  if (pathname === '/workbench' && project?.id === projectId) return null;
  return () => {
    select(projectId);
    void navigate({ to: '/workbench' });
  };
}

function AppRow({ app, onOpen }: { readonly app: RunningApp; readonly onOpen: () => void }) {
  const stop = useStopApp();
  const open = useOpenApp(app);
  const { projects } = useSelectedProject();
  const project = projects.data?.find((p) => p.id === app.projectId)?.name;
  const facts = [
    // A copy's own label often starts with its project's name.
    project === undefined || app.label.startsWith(project) ? null : project,
    app.bytes === null ? 'Measuring memory' : `${gigabytes(app.bytes)} GB`,
    app.refusesStop === null ? idleText(app.idleMs) : null,
  ].filter((fact) => fact !== null);
  return (
    <Group wrap="nowrap" gap="sm" px="md" py="sm" data-testid="running-app">
      <ProjectTile name={project ?? app.label} projectId={app.projectId} size={28} />
      <Stack gap={2} flex={1} miw={0}>
        <Text size="sm" fw={500} lh={1.3} truncate title={app.label}>
          {app.label}
        </Text>
        <Text size="xs" c="dimmed" lh={1.35}>
          {facts.join(' · ')}
        </Text>
        {app.refusesStop === null ? null : (
          <Text size="xs" c="dimmed" lh={1.35}>
            {WHY_NOT[app.refusesStop]}
          </Text>
        )}
      </Stack>
      <Group gap={6} wrap="nowrap">
        {open === null ? null : (
          <Button
            size="compact-xs"
            variant="default"
            onClick={() => {
              onOpen();
              open();
            }}
          >
            Open
          </Button>
        )}
        {app.refusesStop === null ? (
          <Button
            size="compact-xs"
            variant="default"
            loading={stop.isPending}
            onClick={() => {
              stop.mutate(app.target, {
                onError: (error) => {
                  notifications.show({
                    color: 'red',
                    title: "Couldn't stop it",
                    message: error.message,
                  });
                },
              });
            }}
          >
            Stop
          </Button>
        ) : null}
      </Group>
    </Group>
  );
}

/**
 * The running copy apps as one button ("2 Apps Running", a green dot before it), opening a list under it: what
 * they use of the copy budget ("5.8 of 8 GB", with a bar; the budget, not the Mac's memory), then each app with its
 * project, Open, and Stop or why it has none. Nothing when no app runs.
 */
export function RunningApps() {
  const [opened, setOpened] = useState(false);
  const apps = useRunningApps();
  const data = apps.data;
  if (data === undefined || data.apps.length === 0) return null;
  const count = data.apps.length;
  const used = Math.min(100, (data.inUseBytes / Math.max(1, data.budgetBytes)) * 100);
  return (
    <Popover
      width={340}
      position="bottom-end"
      withArrow
      arrowPosition="center"
      shadow="md"
      opened={opened}
      onChange={setOpened}
    >
      <Popover.Target>
        <Button
          variant="default"
          size="xs"
          data-testid="running-apps-line"
          onClick={() => {
            setOpened(!opened);
          }}
          leftSection={
            <Box
              aria-hidden
              w={8}
              h={8}
              style={{ borderRadius: '50%', background: 'var(--mantine-color-green-6)' }}
            />
          }
        >
          {count === 1 ? '1 App Running' : `${String(count)} Apps Running`}
        </Button>
      </Popover.Target>
      <Popover.Dropdown p={0}>
        <Stack gap={0} aria-label="Running apps" role="group">
          <Stack gap={6} px="md" py="sm">
            <Group justify="space-between" gap="sm">
              <Text size="xs" c="dimmed">
                Memory for Apps
              </Text>
              <Text size="xs" fw={500}>
                {`${gigabytes(data.inUseBytes)} of ${gigabytes(data.budgetBytes)} GB`}
              </Text>
            </Group>
            <Progress value={used} size={4} aria-hidden />
          </Stack>
          {data.apps.map((app) => (
            <Fragment key={app.copyId}>
              <Divider />
              <AppRow
                app={app}
                onOpen={() => {
                  setOpened(false);
                }}
              />
            </Fragment>
          ))}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
