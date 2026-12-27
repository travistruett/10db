import {
  GithubState,
  SharingState,
  type GithubStatusDto,
  type SharingStatusDto,
} from '@10db/contracts';
import { Box, Group, Stack, Text } from '@mantine/core';
import { IconCheck, IconQuestionMark, IconX } from '@tabler/icons-react';
import { useAccounts } from '../../daemon/account-queries';
import { useAdmission } from '../../daemon/admission-queries';
import { useGithubStatus } from '../../daemon/github-queries';
import { usePowerFacts } from '../../daemon/sharing-queries';
import { useMacName, useRemoteHost } from '../../hosts/remote-host';
import { AccountStatus, accountStatus } from './accounts/account-status';
import { useOpenAtLogin, useOpenAtLoginOffered } from './host-power-cards';
import { SettingsSectionKey } from './sections';
import { SettingsCard } from './setting-row';
import { SettingsLink } from './settings-link';

const UNREADABLE = "10db couldn't read this.";
/** The daemon's disk floor is in decimal gigabytes. */
const GB = 1_000_000_000;

/**
 * A row passes, needs the builder, or couldn't be read; only a pass counts toward Ready. `OnHost` is one a paired
 * device can never read, so it is left out of the count and named beside it.
 */
const Check = { Pass: 'pass', Fail: 'fail', Unread: 'unread', OnHost: 'on-host' } as const;
type Check = (typeof Check)[keyof typeof Check];

interface HostRow {
  readonly title: string;
  readonly check: Check;
  readonly line: string;
  /** The Settings page that fixes it, when the fix is not on this page. */
  readonly fix?: { readonly section: SettingsSectionKey; readonly label: string };
}

function Mark({ check }: { readonly check: Check }) {
  switch (check) {
    case Check.Pass:
      return <IconCheck size={18} color="var(--mantine-color-green-6)" aria-label="Done" />;
    case Check.Fail:
      return <IconX size={18} color="var(--mantine-color-red-6)" aria-label="Needs attention" />;
    case Check.Unread:
      return (
        <IconQuestionMark size={18} color="var(--mantine-color-yellow-6)" aria-label="Unread" />
      );
    case Check.OnHost:
      return <IconQuestionMark size={18} color="var(--mantine-color-dimmed)" aria-label="Unread" />;
  }
}

function FixLink({ fix }: { readonly fix: NonNullable<HostRow['fix']> }) {
  return (
    <SettingsLink section={fix.section} style={{ flexShrink: 0 }}>
      {fix.label}
    </SettingsLink>
  );
}

function Row({ row }: { readonly row: HostRow }) {
  return (
    <Group align="flex-start" wrap="nowrap" gap="sm" px="md" py="sm" data-check={row.check}>
      <Box
        h="calc(var(--mantine-font-size-sm) * var(--mantine-line-height-sm))"
        style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}
      >
        <Mark check={row.check} />
      </Box>
      <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" fw={500}>
          {row.title}
        </Text>
        <Text size="xs" c="dimmed">
          {row.line}
        </Text>
      </Stack>
      {row.fix === undefined || row.check === Check.Pass ? null : <FixLink fix={row.fix} />}
    </Group>
  );
}

const unread = (title: string, reading: boolean, fix?: HostRow['fix']): HostRow => ({
  title,
  check: Check.Unread,
  line: reading ? 'Reading…' : UNREADABLE,
  ...(fix === undefined ? {} : { fix }),
});

const GITHUB = 'GitHub signed in';

/** An unreachable GitHub is unread, never signed out (`GithubState`). */
function githubRowOf(
  status: GithubStatusDto,
  mac: string,
  fix: NonNullable<HostRow['fix']>,
): HostRow {
  switch (status.state) {
    case GithubState.SignedIn:
      return {
        title: GITHUB,
        check: Check.Pass,
        line: `Signed in as ${status.login ?? 'GitHub'}.`,
      };
    case GithubState.SignedOut:
      return {
        title: GITHUB,
        check: Check.Fail,
        line: `Pull requests and CI checks need gh signed in on ${mac}.`,
        fix,
      };
    case GithubState.NotInstalled:
      return {
        title: GITHUB,
        check: Check.Fail,
        line: `gh isn't installed on ${mac}; pull requests and CI checks need it.`,
        fix,
      };
    case GithubState.Unreachable:
      return unread(GITHUB, false, fix);
  }
}

function useHostRows(status: SharingStatusDto): HostRow[] {
  const host = useRemoteHost();
  const mac = useMacName();
  const loginOffered = useOpenAtLoginOffered();
  const login = useOpenAtLogin();
  const power = usePowerFacts();
  const github = useGithubStatus();
  const accounts = useAccounts();
  const admission = useAdmission();
  const integrations = { section: SettingsSectionKey.Integrations, label: 'Open Integrations' };
  const accountsFix = { section: SettingsSectionKey.Accounts, label: 'Open Accounts' };
  const capacity = { section: SettingsSectionKey.Capacity, label: 'Open Capacity' };

  const shared: HostRow =
    status.state === SharingState.Ready
      ? {
          title: 'Shared on your tailnet',
          check: Check.Pass,
          line: status.url ?? `Ready: your devices can reach ${mac}.`,
        }
      : {
          title: 'Shared on your tailnet',
          check: Check.Fail,
          // No steps means no Tailscale CLI. A paired device's page has no checklist.
          line:
            host !== null
              ? `Open Remote Access in 10db on ${host.name} to see what stopped it.`
              : status.steps.length === 0
                ? "Tailscale isn't installed on this Mac; get it above."
                : 'Finish the checklist above.',
        };

  const openAtLogin: HostRow = !loginOffered
    ? {
        title: 'Open at Login',
        check: host === null ? Check.Unread : Check.OnHost,
        line:
          host === null
            ? 'Set in the installed 10db app.'
            : `Only 10db on ${host.name} can read and set this.`,
      }
    : login.data === undefined
      ? unread('Open at Login', login.isPending)
      : login.data
        ? { title: 'Open at Login', check: Check.Pass, line: '10db starts when you sign in.' }
        : { title: 'Open at Login', check: Check.Fail, line: 'Turn on Open at Login below.' };

  const reachable: HostRow = status.stayReachable
    ? { title: 'Stay Reachable', check: Check.Pass, line: 'Stays awake while shared.' }
    : { title: 'Stay Reachable', check: Check.Fail, line: 'Turn on Stay Reachable below.' };

  const restart = power.data?.restartsAfterPowerFailure;
  const restarts: HostRow =
    power.data === undefined
      ? unread('Restarts after a power failure', power.isPending)
      : power.data.restartUnreadable
        ? {
            title: 'Restarts after a power failure',
            check: Check.Unread,
            line: `10db couldn't read ${mac}'s restart setting.`,
          }
        : restart === false
          ? {
              title: 'Restarts after a power failure',
              check: Check.Fail,
              line: `Run the command under After a Restart or a Power Cut, once, in Terminal${host === null ? '' : ` on ${host.name}`}.`,
            }
          : {
              title: 'Restarts after a power failure',
              check: Check.Pass,
              line:
                restart === true
                  ? 'Starts again when the power comes back.'
                  : 'Nothing to set. A laptop has no such setting.',
            };

  const githubRow: HostRow =
    github.data === undefined
      ? unread('GitHub signed in', github.isPending, integrations)
      : githubRowOf(github.data, mac, integrations);

  const ready = accounts.data?.filter((a) => accountStatus(a) === AccountStatus.Ready).length;
  const account: HostRow =
    ready === undefined
      ? unread('An account connected', accounts.isPending, accountsFix)
      : ready > 0
        ? {
            title: 'An account connected',
            check: Check.Pass,
            line: ready === 1 ? 'One account is ready.' : `${String(ready)} accounts are ready.`,
          }
        : {
            title: 'An account connected',
            check: Check.Fail,
            line: 'No account is ready to run tasks.',
            fix: accountsFix,
          };

  const free = admission.data?.freeBytes;
  const floor = admission.data?.diskFloorBytes;
  const disk: HostRow =
    free === undefined || free === null || floor === undefined
      ? unread('Free disk', admission.isPending && free === undefined, capacity)
      : {
          title: 'Free disk',
          check: free > floor ? Check.Pass : Check.Fail,
          line: `${String(Math.round(free / GB))} GB free; new tasks wait below ${String(Math.round(floor / GB))} GB.`,
          fix: capacity,
        };

  return [shared, openAtLogin, reachable, restarts, githubRow, account, disk];
}

function FileVaultLine() {
  const mac = useMacName();
  const power = usePowerFacts();
  const on = power.data?.fileVault;
  if (on === undefined || on === null) return null;
  return (
    <Text size="xs" c="dimmed" px="md" py="sm">
      {on
        ? `FileVault is on: after a restart ${mac} waits at the login screen until someone signs in. That is your choice; see After a Restart or a Power Cut.`
        : `FileVault is off: ${mac} can sign in by itself after a restart, if automatic login is on.`}
    </Text>
  );
}

/**
 * Always-On Host: what a Mac that hosts all day still needs, apart from the sharing state, which keeps its own
 * meaning. Every row is a reading another card or page owns; one that can't be read counts as not passing.
 */
export function AlwaysOnHostCard({ status }: { readonly status: SharingStatusDto }) {
  const host = useRemoteHost();
  const rows = useHostRows(status);
  const left = rows.filter((row) => row.check !== Check.Pass && row.check !== Check.OnHost).length;
  return (
    <Box role="group" aria-label="Always-On Host">
      <SettingsCard
        title="Always-On Host"
        description={
          left === 0
            ? host === null
              ? 'Ready to host all day'
              : `Ready to host all day, if Open at Login is on in 10db on ${host.name}`
            : left === 1
              ? '1 thing left'
              : `${String(left)} things left`
        }
      >
        {rows.map((row) => (
          <Row key={row.title} row={row} />
        ))}
        <FileVaultLine />
      </SettingsCard>
    </Box>
  );
}
