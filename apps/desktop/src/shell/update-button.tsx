import type { SelfUpdateStatusDto } from '@10db/contracts';
import { Anchor, Badge, Button, CloseButton, Group, HoverCard, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconDownload } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import { useDismissUpdated, useInstallNow, useSelfUpdate } from '../daemon/self-update-queries';
import { useRemoteHost } from '../hosts/remote-host';
import { SettingsSectionKey } from '../views/settings/sections';
import {
  INSTALL_NOW_CUTS_OFF,
  updateDeadline,
  updateWaitsFor,
} from '../views/settings/update-waits-for';
import { clockTime } from './relative';
import { restingPointerRef } from './resting-pointer';

const SHORT = 7;

/** How long running steps get once lanes pause: the daemon's drain limit, which it does not serve. */
const DRAIN_LIMIT_MINUTES = 10;

const RUNNING_STEPS_GET_TIME = `Running steps get up to ${String(DRAIN_LIMIT_MINUTES)} minutes to finish.`;

/** What the builder can press: the control itself, a button in its card, or nothing. */
const Press = { Control: 'control', Card: 'card', Nothing: 'nothing' } as const;
type Press = (typeof Press)[keyof typeof Press];

/** What the control says, the longer text behind it, and what can be pressed. */
interface UpdateNote {
  readonly label: string;
  readonly text: string;
  /** A second, dimmed line: what pressing costs. */
  readonly detail: string | null;
  readonly color: string;
  readonly press: Press;
}

/**
 * What the control shows for an update, or null with nothing to show. With automatic install off a
 * staged build is a button that waits to be pressed; a failed update is that button again, with the
 * reason; an update under way says what it waits for.
 */
function noteFor(status: SelfUpdateStatusDto): UpdateNote | null {
  const available = status.availableCommit;
  if (status.notInstalling === 'failed' || status.blocker?.kind === 'failed') {
    // Right after a start the daemon has the failure but has not seen the update again yet.
    const canRetry = available !== null;
    return {
      label: canRetry ? 'Update' : 'Update Failed',
      text: status.blocker?.message ?? 'The last update failed.',
      detail: null,
      color: 'red',
      press: canRetry ? Press.Control : Press.Nothing,
    };
  }
  if (available === null) return null;
  const build = (status.readyCommit ?? available).slice(0, SHORT);
  const running = status.midSession.working > 0;
  if (status.draining && status.drainingSince !== null)
    return {
      label: running ? 'Finishing Work to Update…' : 'Updating…',
      text: `Lanes paused at ${clockTime(status.drainingSince)} to install the update to ${build}. What is running gets time to finish, then 10db restarts with the update and lanes resume. ${updateWaitsFor(status)}`,
      detail: INSTALL_NOW_CUTS_OFF,
      color: 'yellow',
      press: Press.Card,
    };
  if (status.installRequested) {
    if (status.notInstalling === 'rolled-back') return null;
    if (status.notInstalling !== null || status.readyCommit === null)
      return {
        label: 'Update Requested',
        text: `10db installs the update to ${build} as soon as its build arrives, then restarts.`,
        detail: null,
        color: 'gray',
        press: Press.Nothing,
      };
    if (running)
      return {
        label: 'Update Waiting',
        text: `10db installs ${build} as soon as nothing is running, then restarts. ${updateWaitsFor(status)}`,
        detail: RUNNING_STEPS_GET_TIME,
        color: 'gray',
        press: Press.Card,
      };
    return {
      label: 'Updating…',
      text: `10db is installing ${build} and restarts in a moment.`,
      detail: null,
      color: 'yellow',
      press: Press.Nothing,
    };
  }
  if (status.notInstalling !== null) return null;
  if (status.enabled) {
    const deadline = updateDeadline(status);
    if (deadline === null) return null;
    return {
      label: 'Update Waiting',
      text: `An update to ${build} is ready. 10db installs it as soon as nothing is running. If it is still waiting at ${deadline}, lanes pause so it can install. ${updateWaitsFor(status)}`.trimEnd(),
      detail: RUNNING_STEPS_GET_TIME,
      color: 'gray',
      press: Press.Card,
    };
  }
  if (status.readyCommit === null) return null;
  return {
    label: 'Update',
    text: `10db ${build} is ready. Update restarts 10db with it.`,
    detail: running
      ? `What is running gets up to ${String(DRAIN_LIMIT_MINUTES)} minutes to finish first, and nothing new starts meanwhile.`
      : 'Nothing is running, so it restarts right away.',
    color: 'blue',
    press: Press.Control,
  };
}

/**
 * The update's control at the top right of the window: Update when a build waits to be asked for or
 * an update failed, what an update under way waits for, and after a restart that 10db updated and to
 * which build. In a window showing another Mac it is that Mac's update, and says so.
 */
export function UpdateButton() {
  const status = useSelfUpdate().data;
  const host = useRemoteHost();
  // Held here rather than in the card, which unmounts when the pointer leaves: a press stays pending.
  const installNow = useInstallNow();
  const dismiss = useDismissUpdated();
  if (status === undefined) return null;
  const note = noteFor(status);
  const updatedTo = status.updatedTo?.slice(0, SHORT) ?? null;
  if (note === null && updatedTo === null) return null;
  const app = host === null ? '10db' : `10db on ${host.name}`;
  const install = (): void => {
    installNow.mutate();
  };
  return (
    // At the bar's end, after the view's actions (`app-frame.module.css`). A drawer's or dialog's × can
    // sit right over it, so a pointer left resting there does not open the card.
    <Group ref={restingPointerRef} gap={8} wrap="nowrap" style={{ flex: 'none' }} data-update="">
      {updatedTo === null ? null : (
        <Badge
          role="status"
          variant="light"
          color="green"
          size="lg"
          radius="xl"
          tt="none"
          fw={500}
          title={`${app} restarted to install this build.`}
          rightSection={
            <CloseButton
              size="xs"
              aria-label="Dismiss"
              onClick={() => {
                dismiss.mutate();
              }}
            />
          }
        >
          {host === null ? 'Updated' : `${host.name} Updated`} to {updatedTo}
        </Badge>
      )}
      {note === null ? null : (
        <HoverCard width={340} position="bottom-end" withArrow openDelay={150}>
          <HoverCard.Target>
            {note.press === Press.Control ? (
              <Button
                size="compact-sm"
                radius="xl"
                color={note.color}
                loading={installNow.isPending}
                leftSection={
                  note.color === 'red' ? (
                    <IconAlertCircle size={14} stroke={1.8} aria-hidden />
                  ) : (
                    <IconDownload size={14} stroke={1.8} aria-hidden />
                  )
                }
                onClick={install}
              >
                {note.label}
              </Button>
            ) : (
              <Badge
                component="button"
                type="button"
                role="status"
                aria-label={note.label}
                variant="light"
                color={note.color}
                size="lg"
                radius="xl"
                tt="none"
                fw={500}
                leftSection={<IconDownload size={14} stroke={1.5} aria-hidden />}
                style={{ cursor: 'default' }}
              >
                {note.label}
              </Badge>
            )}
          </HoverCard.Target>
          <HoverCard.Dropdown>
            <Stack gap={6}>
              <Text size="sm" fw={500}>
                Update {app}
              </Text>
              <Text size="xs">{note.text}</Text>
              {note.detail === null ? null : (
                <Text size="xs" c="dimmed">
                  {note.detail}
                </Text>
              )}
              {installNow.isError ? (
                <Text size="xs" c="red" role="alert">
                  {installNow.error.message}
                </Text>
              ) : null}
              <Group justify="space-between" wrap="nowrap">
                <Anchor
                  size="xs"
                  renderRoot={(props) => (
                    <Link
                      {...props}
                      to="/settings/$section"
                      params={{ section: SettingsSectionKey.Updates }}
                    />
                  )}
                >
                  Update Settings
                </Anchor>
                {note.press === Press.Card ? (
                  <Button
                    variant="default"
                    size="xs"
                    loading={installNow.isPending}
                    onClick={install}
                  >
                    Install Now
                  </Button>
                ) : null}
              </Group>
            </Stack>
          </HoverCard.Dropdown>
        </HoverCard>
      )}
    </Group>
  );
}
