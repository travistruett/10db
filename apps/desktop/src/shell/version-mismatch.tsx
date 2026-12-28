import { PROTOCOL_VERSION } from '@10db/contracts';
import { Alert, Button, Center, Code, CopyButton, Group, Stack, Text, Title } from '@mantine/core';
import { useEffect, useState } from 'react';
import type { HostRef } from '../daemon/connection';
import { hostsAvailable } from '../hosts/host-store';
import { UseThisMac } from '../hosts/use-this-mac';

/** `make install-app` prints the commit it installs to 12 characters, so the host's is shown the same way. */
const SHORT_COMMIT = 12;

/** The command that installs main's newest finished build; it refuses while 10db runs. */
const INSTALL_COMMAND = 'make install-app';

/** A line with something to copy beside it. */
function CopyLine({
  text,
  copy,
  label,
}: {
  readonly text: string;
  readonly copy: string;
  readonly label: string;
}) {
  return (
    <Group gap="xs" wrap="nowrap">
      <Code>{text}</Code>
      <CopyButton value={copy}>
        {({ copied, copy: write }) => (
          <Button size="compact-sm" variant="default" onClick={write}>
            {copied ? 'Copied' : label}
          </Button>
        )}
      </CopyButton>
    </Group>
  );
}

/**
 * This app is older than the host's 10db: the host's commit, to compare with the one `make install-app`
 * prints (the script takes a branch or tag, never a commit), and the two ways to update this app.
 */
function AppIsOlder({ host, commit }: { readonly host: HostRef; readonly commit: string | null }) {
  return (
    <Stack gap="sm" align="flex-start">
      {commit === null ? (
        <Text size="sm">{`${host.name} runs a build from source, with no commit to compare.`}</Text>
      ) : (
        <Group gap="xs">
          <Text size="sm">{`${host.name} runs`}</Text>
          <CopyLine text={commit.slice(0, SHORT_COMMIT)} copy={commit} label="Copy" />
        </Group>
      )}
      <Text size="sm">1. Quit 10db, then run this in your 10db checkout:</Text>
      <CopyLine text={INSTALL_COMMAND} copy={INSTALL_COMMAND} label="Copy Command" />
      <Text size="sm" c="dimmed">
        {`It installs main's newest finished build and prints its commit; compare it with ${host.name}'s.`}
      </Text>
      <Text size="sm">
        {`2. Use This Mac. This Mac's own 10db fetches main's newest finished build within minutes: press Update at the top right, unless it installs by itself. Switch back to ${host.name} after.`}
      </Text>
    </Stack>
  );
}

/** The daemon version this page last loaded itself again for, so a build that still differs is not reloaded for good. */
const RELOADED_FOR_KEY = 'tendb.reloadedForVersion';

/** Whether this page has loaded itself again for `version`; the first call for one marks it. */
function reloadedFor(version: number): boolean {
  try {
    if (sessionStorage.getItem(RELOADED_FOR_KEY) === String(version)) return true;
    sessionStorage.setItem(RELOADED_FOR_KEY, String(version));
    return false;
  } catch {
    return true;
  }
}

/** The phone's page comes from the Mac's own 10db, so after an update there a reload brings the matching one. */
function UpdatedOnHost({
  host,
  daemonVersion,
}: {
  readonly host: HostRef;
  readonly daemonVersion: number;
}) {
  useEffect(() => {
    if (!reloadedFor(daemonVersion)) window.location.reload();
  }, [daemonVersion]);
  return (
    <Center h="100dvh" px="lg">
      <Stack align="center">
        <Title order={2} ta="center">
          10db was updated
        </Title>
        <Text ta="center">{`${host.name} runs a newer 10db. Reload to use it here.`}</Text>
        <Button
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload
        </Button>
      </Stack>
    </Center>
  );
}

export function VersionMismatch({
  daemonVersion,
  commit,
  host,
  onRetry,
}: {
  readonly daemonVersion: number;
  /** The commit the answering daemon was built from; null for a source run. */
  readonly commit: string | null;
  /** The Mac whose daemon answered, when it is not this one. */
  readonly host?: HostRef;
  /** Asks the daemon's health again at once. */
  readonly onRetry: () => void;
}) {
  const [reason, setReason] = useState<string | null>(null);
  if (host !== undefined && !hostsAvailable())
    return <UpdatedOnHost host={host} daemonVersion={daemonVersion} />;
  if (host !== undefined) {
    // Which side is older: the one with the lower protocol version.
    const appIsOlder = daemonVersion > PROTOCOL_VERSION;
    return (
      <Center h="100vh">
        <Stack align="center" maw={520}>
          <Title order={2}>{`Can't Show ${host.name}`}</Title>
          <Text ta="center">
            {appIsOlder
              ? `This app is older than ${host.name}'s 10db.`
              : `${host.name}'s 10db is older than this app.`}
          </Text>
          <Text size="sm" c="dimmed" ta="center">
            {`This window speaks protocol version ${String(PROTOCOL_VERSION)}; ${host.name}'s 10db speaks version ${String(daemonVersion)}.`}
          </Text>
          {appIsOlder ? (
            <AppIsOlder host={host} commit={commit} />
          ) : (
            <Text size="sm" ta="center">
              {`Update 10db on ${host.name}: press Update at the top right of it there, unless it installs by itself.`}
            </Text>
          )}
          {reason === null ? null : (
            <Alert color="red" title="Couldn't Use This Mac">
              {reason}
            </Alert>
          )}
          <Group>
            {appIsOlder ? null : <Button onClick={onRetry}>Retry</Button>}
            <UseThisMac onError={setReason} />
          </Group>
        </Stack>
      </Center>
    );
  }
  return (
    <Center h="100vh">
      <Stack align="center" maw={480}>
        <Title order={2}>10db needs a restart</Title>
        <Text ta="center">
          This window speaks protocol version {PROTOCOL_VERSION}, but the running daemon speaks
          version {daemonVersion}. Quit 10db from the menu bar and open it again, so both come from
          the same build.
        </Text>
      </Stack>
    </Center>
  );
}
