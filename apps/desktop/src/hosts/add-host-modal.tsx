import { Alert, Button, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useState, type SyntheticEvent } from 'react';
import { useSharing } from '../daemon/sharing-queries';
import { selectHost } from './host-store';
import { hostPairingFailureText, pairWithHost, parseHostAddress } from './pair-host';
import { useRemoteHost } from './remote-host';
import { useHostState } from './use-host-state';
import { ModalActions } from '../shell/modal-actions';

/** The name a failure names: the host's tailnet name once it parses, else what was typed. */
function displayName(typed: string): string {
  const parsed = parseHostAddress(typed);
  return parsed === null ? typed.trim() : new URL(parsed.url).hostname;
}

/**
 * Add Host: the other Mac's tailnet name and the code from its Pair a Device dialog. Pasting the pairing link
 * whole fills the code too. Pairing reloads the window onto the host; a refusal keeps the form and says why.
 * A host already listed and not rejected is shown rather than paired again, which would leave a second device
 * for this Mac on it.
 */
export function AddHostModal({
  opened,
  onClose,
}: {
  readonly opened: boolean;
  readonly onClose: () => void;
}) {
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [pairing, setPairing] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const ownName = useSharing().data?.fqdn?.toLowerCase() ?? null;
  const hosts = useHostState().data?.hosts ?? [];
  const shownUrl = useRemoteHost()?.url ?? null;
  const typedUrl = parseHostAddress(address)?.url ?? null;
  const listed = hosts.find((host) => host.url === typedUrl && !host.rejected) ?? null;
  const alreadyShown = listed !== null && listed.url === shownUrl;

  const show = (url: string) => {
    setPairing(true);
    setReason(null);
    // Success reloads the window onto the host.
    selectHost(url).catch((error: unknown) => {
      setPairing(false);
      setReason(error instanceof Error ? error.message : String(error));
    });
  };

  return (
    <Modal opened={opened} onClose={onClose} title="Add Host" centered>
      <Stack
        gap="md"
        component="form"
        onSubmit={(event: SyntheticEvent) => {
          event.preventDefault();
          if (listed !== null) {
            if (!alreadyShown) show(listed.url);
            return;
          }
          const parsed = parseHostAddress(address);
          // Showing this Mac as its own host would stop the daemon the window reaches it through.
          if (parsed !== null && ownName !== null && new URL(parsed.url).hostname === ownName) {
            setReason(
              `${ownName} is this Mac. Add Host is for another Mac; this window already shows this one.`,
            );
            return;
          }
          setPairing(true);
          setReason(null);
          // Success reloads the window onto the host.
          pairWithHost({ address, code }).catch((error: unknown) => {
            setPairing(false);
            setReason(hostPairingFailureText(error, displayName(address)));
          });
        }}
      >
        <Text size="sm">
          On the other Mac, open Settings › Devices and press Pair a Device. Type its tailnet name
          and the code shown, or paste its pairing link.
        </Text>
        {reason === null ? null : (
          <Alert color="red" title="Not Added">
            {reason}
          </Alert>
        )}
        <TextInput
          label="Host Name"
          placeholder="studio.tail1a2b.ts.net"
          value={address}
          onChange={(event) => {
            const typed = event.currentTarget.value;
            setAddress(typed);
            const linked = parseHostAddress(typed)?.code ?? null;
            if (linked !== null) setCode(linked);
          }}
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          data-autofocus
        />
        {listed === null ? (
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
        ) : (
          <Alert color="blue" title={`Already paired with ${listed.name}`}>
            {alreadyShown
              ? `This window already shows ${listed.name}.`
              : listed.paired
                ? `This Mac already holds a key for ${listed.name}, so it needs no new code.`
                : `Show ${listed.name}, and the window asks for a code there if it needs one.`}
          </Alert>
        )}
        <ModalActions>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          {listed === null ? (
            <Button
              type="submit"
              loading={pairing}
              disabled={address.trim() === '' || code.trim() === ''}
            >
              Add Host
            </Button>
          ) : (
            <Button type="submit" loading={pairing} disabled={alreadyShown}>
              {`Show ${listed.name}`}
            </Button>
          )}
        </ModalActions>
      </Stack>
    </Modal>
  );
}
