import {
  Alert,
  Button,
  Center,
  Group,
  MantineProvider,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useState, type SyntheticEvent } from 'react';
import type { HostRef } from '../daemon/connection';
import { cssVariablesResolver, theme } from '../theme';
import { readHostState, selectHost } from './host-store';
import { hostPairingFailureText, pairWithHost } from './pair-host';

/** Use This Mac: the window goes back to this Mac's own daemon, and the host's entry stays for later. */
function UseThisMac({ onError }: { readonly onError: (reason: string) => void }) {
  const [leaving, setLeaving] = useState(false);
  return (
    <Button
      variant="default"
      loading={leaving}
      onClick={() => {
        setLeaving(true);
        selectHost(null).catch((error: unknown) => {
          setLeaving(false);
          onError(error instanceof Error ? error.message : String(error));
        });
      }}
    >
      Use This Mac
    </Button>
  );
}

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

/** The host holds no device for this Mac any more (revoked, or the item is gone): a new code pairs it again. */
function CodeForm({ host }: { readonly host: HostRef }) {
  const [code, setCode] = useState('');
  const [pairing, setPairing] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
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
        {`This Mac no longer holds a key for ${host.name}. On ${host.name}, open Settings › Devices and press Pair a Device, then type the code shown.`}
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
    </Stack>
  );
}

/**
 * What the window shows in place of the app when the selected host is unpaired: the host's name, and either the
 * Keychain's refusal with Retry, or a code field. Both offer Use This Mac.
 */
export function PairAgain({
  host,
  keychainError,
}: {
  readonly host: HostRef;
  readonly keychainError: string | null;
}) {
  const [refused, setRefused] = useState(keychainError);
  return (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="dark"
    >
      <Center h="100dvh" p="lg" data-tauri-drag-region>
        <Stack maw={460} w="100%">
          {refused === null ? (
            <CodeForm host={host} />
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
        </Stack>
      </Center>
    </MantineProvider>
  );
}
