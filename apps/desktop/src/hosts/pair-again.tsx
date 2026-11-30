import { Alert, Button, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState, type SyntheticEvent } from 'react';
import type { HostRef } from '../daemon/connection';
import { HostScreen } from './host-screen';
import { readHostState, removeHost } from './host-store';
import { hostPairingFailureText, pairWithHost } from './pair-host';
import { UseThisMac } from './use-this-mac';

/**
 * The Keychain refused the host's item (locked, denied). The item may be fine once it unlocks, and pairing again
 * would leave a second device on the host, so there is no code field: Retry asks the Keychain again.
 */
function KeychainRefused({
  host,
  words,
  onPaired,
  onUnpaired,
}: {
  readonly host: HostRef;
  readonly words: string;
  readonly onPaired: () => void;
  readonly onUnpaired: (keychainError: string | null) => void;
}) {
  const [checking, setChecking] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  return (
    <Stack gap="md">
      <Title order={2}>{`macOS wouldn't give 10db its key for ${host.name}`}</Title>
      <Alert color="yellow" title="The Keychain Said">
        {words}
      </Alert>
      <Text size="sm">
        Unlock the login Keychain, or allow 10db when macOS asks, then press Retry.
      </Text>
      {reason === null ? null : <Alert color="red">{reason}</Alert>}
      <Group>
        <Button
          loading={checking}
          onClick={() => {
            setChecking(true);
            readHostState({ retry: true }).then(
              (state) => {
                setChecking(false);
                const entry = state.hosts.find((listed) => listed.url === host.url);
                if (entry?.paired === true) onPaired();
                else onUnpaired(state.keychainError);
              },
              (error: unknown) => {
                setChecking(false);
                setReason(error instanceof Error ? error.message : String(error));
              },
            );
          }}
        >
          Retry
        </Button>
        <UseThisMac onError={setReason} />
      </Group>
    </Stack>
  );
}

/**
 * Something at the host's address answered 401 to this Mac's key this launch. The host may have revoked this Mac,
 * or another daemon may be answering there, so the key is kept: Retry tries it again, a code pairs again, and
 * Remove drops the host and its key, sending nothing, since the key no longer opens it.
 */
function RejectedActions({
  host,
  onError,
}: {
  readonly host: HostRef;
  readonly onError: (reason: string) => void;
}) {
  const [busy, setBusy] = useState<'retry' | 'remove' | null>(null);
  const failed = (error: unknown) => {
    setBusy(null);
    onError(error instanceof Error ? error.message : String(error));
  };
  return (
    <Group>
      <Button
        variant="default"
        loading={busy === 'retry'}
        disabled={busy === 'remove'}
        onClick={() => {
          setBusy('retry');
          readHostState({ retry: true }).then(() => {
            window.location.reload();
          }, failed);
        }}
      >
        Retry
      </Button>
      <Button
        variant="default"
        color="red"
        loading={busy === 'remove'}
        disabled={busy === 'retry'}
        onClick={() => {
          setBusy('remove');
          // Removing the shown host reloads the window onto This Mac.
          removeHost(host.url).catch(failed);
        }}
      >
        {`Remove ${host.name}`}
      </Button>
    </Group>
  );
}

/** The host holds no device for this Mac any more (revoked, refused, or the item is gone): a new code pairs it. */
function CodeForm({ host, rejected }: { readonly host: HostRef; readonly rejected: boolean }) {
  const [code, setCode] = useState('');
  const [pairing, setPairing] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const how = `On ${host.name}, open Settings › Devices and press Pair a Device, then type the code shown.`;
  return (
    <Stack
      gap="md"
      component="form"
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        setPairing(true);
        setReason(null);
        // Success reloads the window onto the host.
        pairWithHost({ address: host.url, code }).catch((error: unknown) => {
          setPairing(false);
          setReason(hostPairingFailureText(error, host.name));
        });
      }}
    >
      <Title order={2}>{`Pair Again with ${host.name}`}</Title>
      <Text size="sm">
        {rejected
          ? `${host.name} didn't accept this Mac's key. It may have revoked this Mac, or another 10db may be answering at its address. Retry if ${host.name} was restarting; otherwise pair again. ${how}`
          : `This Mac no longer holds a key for ${host.name}. ${how}`}
      </Text>
      {reason === null ? null : (
        <Alert color="red" title="Not Paired">
          {reason}
        </Alert>
      )}
      <TextInput
        label="Code"
        value={code}
        onChange={(event) => {
          setCode(event.currentTarget.value);
        }}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        styles={{ input: { letterSpacing: '0.2em', fontVariantNumeric: 'tabular-nums' } }}
      />
      <Group>
        <Button type="submit" loading={pairing} disabled={code.trim() === ''}>
          Pair
        </Button>
        <UseThisMac onError={setReason} />
      </Group>
      {rejected ? <RejectedActions host={host} onError={setReason} /> : null}
    </Stack>
  );
}

/**
 * What the window shows in place of the app when the selected host is unpaired: the host's name, and either the
 * Keychain's refusal with Retry, or a code field (with Retry and Remove when the host refused this Mac's key).
 * Each offers Use This Mac.
 */
export function PairAgain({
  host,
  keychainError,
  rejected,
}: {
  readonly host: HostRef;
  readonly keychainError: string | null;
  readonly rejected: boolean;
}) {
  const [refused, setRefused] = useState(keychainError);
  return (
    <HostScreen>
      {refused === null ? (
        <CodeForm host={host} rejected={rejected} />
      ) : (
        <KeychainRefused
          host={host}
          words={refused}
          onPaired={() => {
            window.location.reload();
          }}
          onUnpaired={setRefused}
        />
      )}
    </HostScreen>
  );
}
