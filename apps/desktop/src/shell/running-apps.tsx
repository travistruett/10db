import { StopRefusal, type RunningApp } from '@10db/contracts';
import { Box, Button, Divider, Group, Popover, Stack, Text } from '@mantine/core';
import { Fragment } from 'react';
import { notifications } from '@mantine/notifications';
import { useNavigate } from '@tanstack/react-router';
import { useRunningApps, useStopApp } from '../daemon/app-runtime-queries';

const GB = 1_000_000_000;

const gigabytes = (bytes: number): string => {
  const value = bytes / GB;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

/** Why an app's Stop is off, in the builder's words. */
const WHY_NOT: Record<StopRefusal, string> = {
  [StopRefusal.Pass]: 'A pass runs it: end the pass to stop it',
  [StopRefusal.Preview]: 'A Preview is showing it',
  [StopRefusal.LiveRun]: "A task's run is using it",
  [StopRefusal.Leased]: 'Something is using it now',
  [StopRefusal.Share]: 'A review link is showing it',
};

function idleText(idleMs: number): string {
  const minutes = Math.floor(idleMs / 60_000);
  return minutes < 1 ? 'in use now' : `idle ${String(minutes)} min`;
}

function AppRow({ app }: { readonly app: RunningApp }) {
  const stop = useStopApp();
  const navigate = useNavigate();
  const open = (): void => {
    if (app.target.kind === 'task')
      void navigate({ to: '/board', search: { task: app.target.taskId } });
    else void navigate({ to: '/workbench' });
  };
  return (
    <Group justify="space-between" wrap="nowrap" gap="sm" data-testid="running-app">
      <Stack gap={0} style={{ minWidth: 0 }}>
        <Text size="sm" truncate>
          {app.label}
        </Text>
        <Text size="xs" c="dimmed">
          {app.bytes === null ? 'measuring' : `${gigabytes(app.bytes)} GB`} · {idleText(app.idleMs)}
          {app.refusesStop === null ? '' : ` · ${WHY_NOT[app.refusesStop]}`}
        </Text>
      </Stack>
      <Group gap="xs" wrap="nowrap">
        <Button size="compact-xs" variant="default" onClick={open}>
          Open
        </Button>
        <Button
          size="compact-xs"
          variant="default"
          disabled={app.refusesStop !== null}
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
      </Group>
    </Group>
  );
}

/**
 * The running copy apps as one button ("2 Apps Running", a green dot before it), opening a list under it: what
 * they use of the copy budget ("5.8 GB of 8 GB"; the budget, not the Mac's memory), then each app with Open and
 * Stop. Nothing when no app runs.
 */
export function RunningApps() {
  const apps = useRunningApps();
  const data = apps.data;
  if (data === undefined || data.apps.length === 0) return null;
  const count = data.apps.length;
  return (
    <Popover width={360} position="bottom-end" withArrow shadow="md">
      <Popover.Target>
        <Button
          variant="default"
          size="xs"
          data-testid="running-apps-line"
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
      <Popover.Dropdown>
        <Stack gap="xs" aria-label="Running apps" role="group">
          <Text size="xs" c="dimmed">
            {`${gigabytes(data.inUseBytes)} GB of ${gigabytes(data.budgetBytes)} GB`}
          </Text>
          {data.apps.map((app, i) => (
            <Fragment key={app.copyId}>
              {i === 0 ? null : <Divider />}
              <AppRow app={app} />
            </Fragment>
          ))}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
