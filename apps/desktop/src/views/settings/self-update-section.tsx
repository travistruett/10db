import {
  MAX_SELF_UPDATE_WAIT_MINUTES,
  SELF_UPDATE_SWITCH,
  type SelfUpdateStatusDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Anchor,
  Button,
  Group,
  HoverCard,
  NumberInput,
  Stack,
  Switch,
  Text,
} from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import {
  useInstallNow,
  useSelfUpdate,
  useSetSelfUpdate,
  useSetSelfUpdateWait,
} from '../../daemon/self-update-queries';
import { clockTime } from '../../shell/relative';
import { HelpText } from './help-hint';
import { SettingsSectionKey } from './sections';
import { SettingRow, SettingsCard } from './setting-row';
import { useDraft } from './settings-drafts';
import { INSTALL_NOW_CUTS_OFF, updateDeadline, updateWaitsFor } from './update-waits-for';

/** The sentence the daemon's reasons use to send the builder to GitHub's card. */
const SIGN_IN_SENTENCE = 'Settings › Integrations';

const SHORT = 7;
const short = (commit: string): string => commit.slice(0, SHORT);

/**
 * What the builder is told about an update that is available: waiting for an idle moment, or
 * draining the factory for it. Null when none waits.
 */
export function updateProgressText(data: SelfUpdateStatusDto): string | null {
  if (!data.enabled || data.availableCommit === null) return null;
  const build = short(data.availableCommit);
  if (data.notInstalling === 'failed')
    return `The update to ${build} failed, so 10db is not installing it. It tries again when main has a newer commit; to try now, turn "Update 10db by itself" off and on.`;
  if (data.notInstalling === 'rolled-back')
    return `You rolled back from ${build}, so 10db is not installing it. It installs the next finished build, once main has a newer commit; to try ${build} again now, turn "Update 10db by itself" off and on.`;
  if (data.notInstalling === 'unbuilt')
    return `${build} has no finished build yet, so there is nothing to install. 10db looks again every few minutes and installs it when its build finishes.`;
  if (data.notInstalling === 'fetching')
    return `10db is fetching the build of ${build}, or waiting for GitHub to finish it, which can take a few minutes. Nothing is staged yet, so there is nothing to wait for an idle moment with. 10db installs it once the build arrives and nothing is running.`;
  if (data.notInstalling === 'unreachable')
    return `Nothing is staged for ${build} and GitHub cannot be reached, so 10db is not fetching it now. 10db looks again every minute and fetches the build of ${build} once GitHub answers, then installs it when nothing is running.`;
  const waitsFor = updateWaitsFor(data, false);
  if (data.draining && data.drainingSince !== null)
    return `Paused new work at ${clockTime(data.drainingSince)} to install ${build}: no new steps, sessions, gates or ships start while what is running finishes, then 10db restarts with the update and queued lanes pick up again. ${waitsFor} ${INSTALL_NOW_CUTS_OFF}`;
  // Nothing is staged and nothing says why: the daemon has not looked for this build, as while its
  // GitHub reads are paused or slowed.
  if (data.waitingSince === null)
    return `10db has not fetched ${build} yet. It fetches it at a later look at GitHub, then installs it when nothing is running.`;
  const deadline = updateDeadline(data);
  const by = deadline === null ? `in ${String(data.waitMinutes)} minutes` : `at ${deadline}`;
  // The Factory's drain note names the running steps; this row counts them, so it stays a few lines.
  return `${build} is ready and installs when nothing is running, or ${by} at the latest. ${updateWaitsFor(data, false)}`.trimEnd();
}

/**
 * Lets 10db install main's newest finished build by itself, when no task is mid-session. One setting
 * for the whole app, on until the builder turns it off. It follows the repository this app was built
 * from, not a project's.
 */
export function SelfUpdateSection() {
  const status = useSelfUpdate();
  const set = useSetSelfUpdate();
  const setWait = useSetSelfUpdateWait();
  const installNow = useInstallNow();
  const data = status.data;
  const enabled = useDraft({
    saved: data?.enabled,
    save: (on: boolean) => set.mutateAsync(on),
  });
  const wait = useDraft<number | string>({
    saved: data?.waitMinutes,
    save: (minutes) => setWait.mutateAsync(Number(minutes)),
    problem: (value) =>
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= MAX_SELF_UPDATE_WAIT_MINUTES
        ? null
        : `Whole minutes, 0 to ${String(MAX_SELF_UPDATE_WAIT_MINUTES)}`,
  });
  const running =
    data === undefined
      ? null
      : data.runningCommit === null
        ? // The blocker says it already, under the switch.
          data.blocker === null
          ? 'This app is running from source, so it never updates itself.'
          : null
        : `Running ${short(data.runningCommit)}.`;
  const blocker = data?.blocker ?? null;
  const progress = data === undefined ? null : updateProgressText(data);
  const notInstalling = data?.notInstalling ?? null;
  const refused = notInstalling === 'failed' || notInstalling === 'rolled-back';
  // Only an update that is staged and waiting, or already draining, has anything to install now.
  const canInstallNow =
    data !== undefined &&
    data.enabled &&
    data.availableCommit !== null &&
    !refused &&
    notInstalling === null &&
    (data.waitingSince !== null || data.draining);
  return (
    <SettingsCard>
      <SettingRow
        label={SELF_UPDATE_SWITCH}
        description={`Installs main's newest build when no task is mid-session. ${running ?? ''}`.trim()}
        help={
          <HelpText>
            When main has new commits and no task is mid-session, 10db installs its newest finished
            build and restarts. Queued and waiting tasks carry on. It follows the repository this
            app was built from, whatever your projects are.
          </HelpText>
        }
      >
        <Group justify="flex-end" gap="xs" wrap="nowrap">
          {blocker === null ? null : (
            <HoverCard width={300} position="bottom-end" withArrow>
              <HoverCard.Target>
                <ActionIcon
                  variant="subtle"
                  color="red"
                  aria-label="Why 10db will not update itself"
                >
                  <IconAlertCircle size={18} />
                </ActionIcon>
              </HoverCard.Target>
              <HoverCard.Dropdown>
                <Stack gap="xs">
                  <Text size="sm" role="alert">
                    {blocker.message}
                  </Text>
                  {blocker.message.includes(SIGN_IN_SENTENCE) ? (
                    <Anchor
                      size="sm"
                      renderRoot={(props) => (
                        <Link
                          {...props}
                          to="/settings/$section"
                          params={{ section: SettingsSectionKey.Integrations }}
                          search={{ focus: 'github' }}
                        />
                      )}
                    >
                      Open Integrations
                    </Anchor>
                  ) : null}
                </Stack>
              </HoverCard.Dropdown>
            </HoverCard>
          )}
          <Switch
            aria-label={SELF_UPDATE_SWITCH}
            checked={enabled.value ?? false}
            // A blocked update can't run whatever the switch says, so the switch waits for the blocker to go.
            disabled={data === undefined || blocker !== null}
            onChange={(event) => {
              enabled.set(event.currentTarget.checked);
            }}
          />
        </Group>
      </SettingRow>
      {data !== undefined ? (
        <SettingRow
          label="Pause Lanes for a Waiting Update"
          description="Minutes a waiting build may wait before lanes pause."
          help={
            <HelpText>
              When a newer build has waited this many minutes for an idle moment, 10db stops
              starting new steps and gives the running ones time to finish, then installs and
              restarts. A step still running then, or when you choose Install Now, starts again
              first after the restart. 0 pauses at once.
            </HelpText>
          }
        >
          <NumberInput
            aria-label="Minutes before lanes pause"
            min={0}
            max={MAX_SELF_UPDATE_WAIT_MINUTES}
            allowDecimal={false}
            allowNegative={false}
            clampBehavior="none"
            value={wait.value ?? ''}
            error={wait.problem}
            onChange={wait.set}
          />
        </SettingRow>
      ) : null}
      {progress !== null ? (
        <SettingRow
          label={
            refused
              ? 'Update not installing'
              : notInstalling === 'unbuilt'
                ? 'Update has no build yet'
                : notInstalling === 'fetching'
                  ? 'Update being fetched'
                  : notInstalling === 'unreachable' || data?.waitingSince === null
                    ? 'Update not staged'
                    : 'Update waiting'
          }
          description={
            <Text size="sm" c="dimmed" role="status" aria-label="Update status">
              {progress}
            </Text>
          }
        >
          {canInstallNow ? (
            <Button
              variant="default"
              size="xs"
              loading={installNow.isPending}
              onClick={() => {
                installNow.mutate();
              }}
            >
              Install Now
            </Button>
          ) : (
            <span />
          )}
        </SettingRow>
      ) : null}
    </SettingsCard>
  );
}
