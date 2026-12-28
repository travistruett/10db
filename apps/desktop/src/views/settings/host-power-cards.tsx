import type { PowerFactsDto, SharingStatusDto } from '@10db/contracts';
import { Button, Code, CopyButton, Group, Stack, Switch, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { openAtLoginAvailable, readOpenAtLogin, setOpenAtLogin } from '../../desktop/open-at-login';
import { usePowerFacts, useSetStayReachable } from '../../daemon/sharing-queries';
import { useHostIsRemote, useMacName, useRemoteHost } from '../../hosts/remote-host';
import { SettingRow, SettingsCard } from './setting-row';

const OPEN_AT_LOGIN_KEY = ['open-at-login'] as const;
const AUTORESTART_COMMAND = 'sudo pmset -a autorestart 1';

/** Whether this window has Open at Login: its shell's login item is this Mac's, never the one of another Mac it shows. */
export function useOpenAtLoginOffered(): boolean {
  const remote = useHostIsRemote();
  return openAtLoginAvailable() && !remote;
}

/** The shell's login item, read only where the installed app has one. */
export function useOpenAtLogin() {
  return useQuery({
    queryKey: OPEN_AT_LOGIN_KEY,
    queryFn: readOpenAtLogin,
    enabled: useOpenAtLoginOffered(),
  });
}

/** The shell's login item for this app; shown in the installed app only. */
function OpenAtLoginRow() {
  const queryClient = useQueryClient();
  const current = useOpenAtLogin();
  const set = useMutation({
    mutationFn: async (on: boolean) => {
      await setOpenAtLogin(on);
      return on;
    },
    onSuccess: (on) => queryClient.setQueryData(OPEN_AT_LOGIN_KEY, on),
  });
  return (
    <SettingRow
      label="Open at Login"
      description={
        set.isError
          ? set.error.message
          : current.isError
            ? "10db couldn't read this Mac's login item. Reopen Remote Access to try again."
            : 'Starts 10db in the menu bar when you sign in to this Mac, with its window closed.'
      }
    >
      <Group justify="flex-end">
        <Switch
          aria-label="Open at Login"
          checked={current.data ?? false}
          disabled={current.data === undefined || set.isPending}
          onChange={(e) => {
            set.mutate(e.currentTarget.checked);
          }}
        />
      </Group>
    </SettingRow>
  );
}

function StayReachableRow({ status }: { readonly status: SharingStatusDto }) {
  const remote = useHostIsRemote();
  const mac = useMacName();
  const set = useSetStayReachable();
  return (
    <SettingRow
      label="Stay Reachable"
      description={
        set.isError
          ? set.error.message
          : `While sharing is on, keeps ${mac} awake so your devices can reach it, even with no task running.${remote && status.stayReachable ? " Once off, it can sleep, and this device can't wake it." : ''}`
      }
      help="Off until you turn it on, so a laptop that shares for the phone doesn't stay awake on battery. It holds the Mac awake whatever Settings › Keep-Awake says, and only while sharing is on."
    >
      <Group justify="flex-end">
        <Switch
          aria-label="Stay Reachable"
          checked={status.stayReachable}
          disabled={set.isPending}
          onChange={(e) => {
            set.mutate(e.currentTarget.checked);
          }}
        />
      </Group>
    </SettingRow>
  );
}

/** Open at Login and Stay Reachable, settable before Share. */
export function StayOnCard({ status }: { readonly status: SharingStatusDto }) {
  const openAtLogin = useOpenAtLoginOffered();
  const host = useRemoteHost();
  return (
    <SettingsCard
      title={host === null ? 'Keep This Mac Reachable' : `Keep ${host.name} Reachable`}
      searchTerms={['Keep This Mac Reachable']}
    >
      {openAtLogin ? <OpenAtLoginRow /> : null}
      <StayReachableRow status={status} />
    </SettingsCard>
  );
}

function Fact({ children }: { readonly children: string }) {
  return (
    <Text size="sm" ta="right">
      {children}
    </Text>
  );
}

const UNREADABLE = "10db couldn't read this.";

function RestartRow({ facts }: { readonly facts: PowerFactsDto | undefined }) {
  const host = useRemoteHost();
  const mac = useMacName();
  const on = facts?.restartsAfterPowerFailure;
  return (
    <SettingRow
      label="Restart After a Power Failure"
      description={
        on === undefined
          ? 'Reading…'
          : facts?.restartUnreadable === true
            ? `10db couldn't read ${mac}'s restart setting.`
            : on === null
              ? 'Nothing to set. A laptop has no such setting.'
              : on
                ? 'Starts again by itself when the power comes back.'
                : `After a power cut ${mac} stays off until someone presses its power button.`
      }
      below={
        on === false ? (
          <Stack gap={4}>
            <Group gap="sm" wrap="nowrap">
              <Code>{AUTORESTART_COMMAND}</Code>
              <CopyButton value={AUTORESTART_COMMAND}>
                {({ copied, copy }) => (
                  <Button size="compact-sm" variant="default" onClick={copy}>
                    {copied ? 'Copied' : 'Copy Command'}
                  </Button>
                )}
              </CopyButton>
            </Group>
            <Text size="xs" c="dimmed">
              {`Run it once in Terminal${host === null ? '' : ` on ${host.name}`} to turn it on. 10db never runs sudo.`}
            </Text>
          </Stack>
        ) : undefined
      }
    >
      <Fact>{on === undefined || on === null ? '' : on ? 'On' : 'Off'}</Fact>
    </SettingRow>
  );
}

function FileVaultRow({ facts }: { readonly facts: PowerFactsDto | undefined }) {
  const mac = useMacName();
  const on = facts?.fileVault;
  return (
    <SettingRow
      label="FileVault"
      description={
        on === undefined
          ? 'Reading…'
          : on === null
            ? UNREADABLE
            : on
              ? `After a restart, 10db stays down until someone signs in to ${mac}.`
              : `After a restart, ${mac} can sign in by itself if automatic login is on. Its disk isn't encrypted.`
      }
    >
      <Fact>{on === undefined || on === null ? '' : on ? 'On' : 'Off'}</Fact>
    </SettingRow>
  );
}

/** What this Mac does after a restart or a power cut, as macOS reports it; 10db changes none of it. */
export function AfterRestartCard() {
  const power = usePowerFacts();
  const facts: PowerFactsDto | undefined = power.isError
    ? { fileVault: null, restartsAfterPowerFailure: null, restartUnreadable: true }
    : power.data;
  return (
    <SettingsCard title="After a Restart or a Power Cut">
      <RestartRow facts={facts} />
      <FileVaultRow facts={facts} />
    </SettingsCard>
  );
}
