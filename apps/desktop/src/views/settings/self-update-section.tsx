import {
  MAX_SELF_UPDATE_WAIT_MINUTES,
  SELF_UPDATE_SWITCH,
  SelfUpdateBlockerKind,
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

/** Whether an available build installs without the builder pressing Update. */
const installsUnasked = (data: SelfUpdateStatusDto): boolean =>
  data.enabled || data.installRequested;

/**
 * What the builder is told about an update that is available: ready to be asked for, waiting for an
 * idle moment, or draining the factory for it. Null when there is none.
 */
export function updateProgressText(data: SelfUpdateStatusDto): string | null {
  if (data.availableCommit === null) return null;
  const build = short(data.availableCommit);
  if (data.notInstalling === 'failed')
    return `The update to ${build} failed, so 10db is not installing it. It tries again when there is a newer build; to try now, press Update.`;
  if (data.notInstalling === 'rolled-back')
    return `You rolled back from ${build}, so 10db is not installing it. It takes the next newer build; to try ${build} again now, flip "${SELF_UPDATE_SWITCH}" and flip it back.`;
  // What happens once a build that is not here yet arrives.
  const onArrival = installsUnasked(data)
    ? 'installs it when nothing is running'
    : 'shows the Update button';
  if (data.notInstalling === 'unbuilt')
    return `${build} has no finished build yet, so there is nothing to install. 10db looks again every few minutes and ${onArrival} when its build finishes.`;
  if (data.notInstalling === 'fetching')
    return `10db is fetching the build of ${build}, or waiting for GitHub to finish it, which can take a few minutes. Nothing is staged yet. Once the build arrives, 10db ${onArrival}.`;
  if (data.notInstalling === 'unreachable')
    return `Nothing is staged for ${build} and GitHub cannot be reached, so 10db is not fetching it now. 10db looks again every minute and fetches the build of ${build} once GitHub answers, then ${onArrival}.`;
  if (data.draining && data.drainingSince !== null)
    return `Paused new work at ${clockTime(data.drainingSince)} to install ${build}: no new steps, sessions, gates or ships start while what is running finishes, then 10db restarts with the update and queued lanes pick up again. ${updateWaitsFor(data, false)} ${INSTALL_NOW_CUTS_OFF}`;
  // Nothing is staged and nothing says why: the daemon has not looked for this build, as while its
  // GitHub reads are paused or slowed.
  if (data.waitingSince === null)
    return `10db has not fetched ${build} yet. It fetches it at a later look at GitHub, then ${onArrival}.`;
  if (!installsUnasked(data))
    return `${build} is ready. Press Update to restart 10db with it; it does not restart by itself.`;
  const deadline = updateDeadline(data);
  const by = deadline === null ? `in ${String(data.waitMinutes)} minutes` : `at ${deadline}`;
  // The title bar's control names the running steps; this row counts them, so it stays a few lines.
  return `${build} is ready and installs when nothing is running, or ${by} at the latest. ${updateWaitsFor(data, false)}`.trimEnd();
}

/** The reasons that last, whatever the builder does here: no switch of theirs can do anything. */
const LASTING_BLOCKERS: ReadonlySet<SelfUpdateBlockerKind> = new Set([
  SelfUpdateBlockerKind.enum.source,
  SelfUpdateBlockerKind.enum['no-repository'],
  SelfUpdateBlockerKind.enum['not-in-applications'],
  SelfUpdateBlockerKind.enum['gh-missing'],
]);

/**
 * Whether 10db installs main's newest finished build by itself, when no task is mid-session. One
 * setting for the whole app, off until the builder turns it on: until then a build waits to be asked
 * for. It follows the repository this app was built from, not a project's.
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
  // Only an update that is staged, already draining, or failed has anything to press.
  const canInstallNow =
    data !== undefined &&
    data.availableCommit !== null &&
    (notInstalling === 'failed' ||
      (notInstalling === null && (data.waitingSince !== null || data.draining)));
  // An update not yet asked for is Update, as at the top right; one on its way is hurried.
  const asks = notInstalling === 'failed' || (data !== undefined && !installsUnasked(data));
  return (
    <SettingsCard>
      <SettingRow
        label={SELF_UPDATE_SWITCH}
        description={`Installs the newest build and restarts when no task is mid-session. Off, a build waits for you to press Update. ${running ?? ''}`.trim()}
        help={
          <HelpText>
            On, 10db installs the newest finished build and restarts when no task is mid-session,
            which suits unattended runs. Off, the build waits behind the Update button at the top
            right and 10db does not restart by itself. Either way queued and waiting tasks carry on.
            It follows the repository this app was built from, whatever your projects are.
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
            // A lasting blocker stops every update, so the switch waits for it to go. A failed update
            // or an unreachable GitHub does not take the choice away.
            disabled={
              data === undefined || (blocker !== null && LASTING_BLOCKERS.has(blocker.kind))
            }
            onChange={(event) => {
              enabled.set(event.currentTarget.checked);
            }}
          />
        </Group>
      </SettingRow>
      {data !== undefined ? (
        <SettingRow
          label="Pause Lanes for a Waiting Update"
          description="Minutes a build installing by itself waits before lanes pause."
          help={
            <HelpText>
              With 10db updating by itself, when a newer build has waited this many minutes for an
              idle moment, 10db stops starting new steps and gives the running ones time to finish,
              then installs and restarts. A step still running then, or when you choose Install Now,
              starts again first after the restart. 0 pauses at once. Pressing Update pauses at
              once.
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
                    : asks
                      ? 'Update ready'
                      : 'Update waiting'
          }
          description={
            <>
              <Text size="sm" c="dimmed" role="status" aria-label="Update status">
                {progress}
              </Text>
              {installNow.isError ? (
                <Text size="sm" c="red" role="alert">
                  {installNow.error.message}
                </Text>
              ) : null}
            </>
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
              {asks ? 'Update' : 'Install Now'}
            </Button>
          ) : (
            <span />
          )}
        </SettingRow>
      ) : null}
    </SettingsCard>
  );
}
