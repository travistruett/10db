import { Alert, Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useState, type SyntheticEvent } from 'react';
import { useSharing } from '../daemon/sharing-queries';
import { hostPairingFailureText, pairWithHost, parseHostAddress } from './pair-host';

/** The name a failure names: the host's tailnet name once it parses, else what was typed. */
function displayName(typed: string): string {
  const parsed = parseHostAddress(typed);
  return parsed === null ? typed.trim() : new URL(parsed.url).hostname;
}

/**
 * Add Host: the other Mac's tailnet name and the code from its Pair a Device dialog. Pasting the pairing link
 * whole fills the code too. Pairing reloads the window onto the host; a refusal keeps the form and says why.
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
  return (
    <Modal opened={opened} onClose={onClose} title="Add Host" centered>
      <Stack
        gap="md"
        component="form"
        onSubmit={(event: SyntheticEvent) => {
          event.preventDefault();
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
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            loading={pairing}
            disabled={address.trim() === '' || code.trim() === ''}
          >
            Add Host
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
