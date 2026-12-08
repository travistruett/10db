import {
  ReviewRoadFailure,
  ReviewRoadTestDto,
  ReviewRoadWarning,
  ReviewRouterState,
  ReviewRouterStatusDto,
  ReviewTunnelState,
  type ConnectReviewRouterBody,
} from '@10db/contracts';
import { Box, Button, Group, PasswordInput, Stack, Text, TextInput } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DaemonRequestError, readJson } from '../../daemon/client';
import { useDaemon } from '../../daemon/provider';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { SettingRow, SettingsCard } from './setting-row';

const TITLE = 'Review Links';
const reviewRouterKeys = { all: ['review-router'] as const };

/** The daemon's words for a refusal; a 403 is a window that isn't this Mac's. */
function refusalWords(error: Error): string {
  return error instanceof DaemonRequestError && error.status === 403
    ? 'Connect from the 10db window on the Mac that runs 10db.'
    : error.message;
}

function useReviewRouter() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: reviewRouterKeys.all,
    queryFn: async () => readJson(await client['review-router'].$get(), ReviewRouterStatusDto),
  });
}

function useConnect() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (body: ConnectReviewRouterBody) =>
      readJson(await client['review-router'].connect.$post({ json: body }), ReviewRouterStatusDto),
    onSuccess: (status) => void queryClient.setQueryData(reviewRouterKeys.all, status),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: reviewRouterKeys.all }),
  });
}

function useRoadTest() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () => readJson(await client['review-router'].test.$post(), ReviewRoadTestDto),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: reviewRouterKeys.all }),
  });
}

function useDisconnect() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () =>
      readJson(await client['review-router'].$delete(), ReviewRouterStatusDto),
    onSuccess: (status) => void queryClient.setQueryData(reviewRouterKeys.all, status),
  });
}

const TUNNEL_WORDS = {
  [ReviewTunnelState.Stopped]: 'Stopped until a link or a Test needs it',
  [ReviewTunnelState.Fetching]: 'Fetching cloudflared',
  [ReviewTunnelState.Starting]: 'Starting',
  [ReviewTunnelState.Running]: 'Running',
  [ReviewTunnelState.Backoff]: 'Restarting after a stop',
  [ReviewTunnelState.Refused]: 'Refused',
} as const satisfies Record<ReviewTunnelState, string>;

function tunnelTone(state: ReviewTunnelState): ConnectionTone {
  switch (state) {
    case ReviewTunnelState.Running:
      return ConnectionTone.Works;
    case ReviewTunnelState.Refused:
    case ReviewTunnelState.Backoff:
      return ConnectionTone.NeedsYou;
    case ReviewTunnelState.Stopped:
    case ReviewTunnelState.Fetching:
    case ReviewTunnelState.Starting:
      return ConnectionTone.Off;
  }
}

function failureWords(failure: ReviewRoadFailure): string {
  switch (failure) {
    case ReviewRoadFailure.RouterUnreachable:
      return "The router didn't answer. Check its address, or that it is deployed.";
    case ReviewRoadFailure.Unauthorized:
      return "The router doesn't know this Mac any more. Disconnect and connect again.";
    case ReviewRoadFailure.TunnelDown:
      return 'No answer came back through the tunnel in 20 seconds.';
    case ReviewRoadFailure.TunnelNotReached:
      return "Cloudflare hasn't reached the new tunnel yet. It can take a few minutes after Connect; Test again.";
    case ReviewRoadFailure.DoorRefused:
      return "The door refused the router's signature: the door key at the router isn't this Mac's. Disconnect and connect again.";
    case ReviewRoadFailure.CpuLimit:
      return "The password check ran over the free plan's CPU limit. A password sign-in can fail until the account moves to the paid plan.";
  }
}

function warningWords(warning: ReviewRoadWarning, result: ReviewRoadTestDto): string {
  switch (warning) {
    case ReviewRoadWarning.ClockSkew:
      return `The router's clock and this Mac's are ${String(Math.abs(result.clockSkewSeconds ?? 0))} seconds apart; a signature is good for 60.`;
    case ReviewRoadWarning.WideToken:
      return "The router's Cloudflare token can do more than tunnels and DNS. Give it a narrower one.";
    case ReviewRoadWarning.TokenPolicy:
      return `The router's Cloudflare token lacks ${result.missingPolicy ?? 'a policy'}.`;
  }
}

function TestResult({ result }: { readonly result: ReviewRoadTestDto }) {
  return (
    <Stack gap={2}>
      {result.failure === null ? (
        <Text size="xs" c="teal">
          The road works: the router reached this Mac's door through the tunnel.
        </Text>
      ) : (
        <Text size="xs" c="red">
          {failureWords(result.failure)}
        </Text>
      )}
      {result.warnings.map((warning) => (
        <Text key={warning} size="xs" c="yellow.8">
          {warningWords(warning, result)}
        </Text>
      ))}
    </Stack>
  );
}

function NotConnected({ refusal }: { readonly refusal: string | null }) {
  const connect = useConnect();
  const [address, setAddress] = useState('');
  const [setupKey, setSetupKey] = useState('');
  return (
    <SettingsCard
      title={TITLE}
      description="A review router lets someone outside your network open a preview from one link. Deploy one with the review router setup guide, then connect this Mac."
    >
      <SettingRow label="Router Address" description="The address the router's deploy printed.">
        <TextInput
          aria-label="Router Address"
          placeholder="https://control.example.com"
          value={address}
          onChange={(event) => {
            setAddress(event.currentTarget.value);
          }}
        />
      </SettingRow>
      <SettingRow label="Setup Key" description="Used once, to connect; 10db never keeps it.">
        <PasswordInput
          aria-label="Setup Key"
          value={setupKey}
          onChange={(event) => {
            setSetupKey(event.currentTarget.value);
          }}
        />
      </SettingRow>
      {refusal === null || connect.isError ? null : (
        <Text size="xs" c="yellow.8" px="md" py="sm">
          {refusal}
        </Text>
      )}
      <Group justify="flex-end" gap="sm" px="md" py="sm" wrap="nowrap">
        {connect.isError ? (
          <Text size="xs" c="red" style={{ flex: 1 }}>
            {refusalWords(connect.error)}
          </Text>
        ) : null}
        <Button
          disabled={address.trim() === '' || setupKey === ''}
          loading={connect.isPending}
          onClick={() => {
            connect.mutate({ address: address.trim(), setupKey });
          }}
        >
          Connect This Mac
        </Button>
      </Group>
    </SettingsCard>
  );
}

function Connected({ status }: { readonly status: ReviewRouterStatusDto }) {
  const test = useRoadTest();
  const disconnect = useDisconnect();
  const [asking, setAsking] = useState(false);
  const result = test.data ?? status.lastTest;
  return (
    <SettingsCard title={TITLE} description="This Mac is connected to a review router.">
      <SettingRow label="Router">
        <Text size="sm" ff="monospace" style={{ overflowWrap: 'anywhere' }}>
          {status.address}
        </Text>
      </SettingRow>
      <SettingRow label="Install">
        <Text size="sm" ff="monospace">
          {status.install}
        </Text>
      </SettingRow>
      <SettingRow
        label="Tunnel"
        {...(status.refusal === null ? {} : { description: status.refusal })}
      >
        <ConnectionStatus tone={tunnelTone(status.tunnel)} label={TUNNEL_WORDS[status.tunnel]} />
      </SettingRow>
      <SettingRow
        label="Test"
        description="Asks the router for one signed request through the tunnel to this Mac."
        below={
          test.isPending ? (
            <Text size="xs" c="dimmed">
              Waiting for an answer through the tunnel. Right after Connect, Cloudflare can take up
              to a minute to reach the new tunnel.
            </Text>
          ) : test.isError ? (
            <Text size="xs" c="red">
              {refusalWords(test.error)}
            </Text>
          ) : result === null ? null : (
            <TestResult result={result} />
          )
        }
      >
        <Group justify="flex-end" gap="sm">
          <Button
            variant="default"
            loading={test.isPending}
            onClick={() => {
              test.mutate();
            }}
          >
            Test
          </Button>
          <Button
            variant="default"
            color="red"
            onClick={() => {
              setAsking(true);
            }}
          >
            Disconnect
          </Button>
        </Group>
      </SettingRow>
      <ConfirmModal
        opened={asking}
        title="Disconnect This Mac?"
        confirmLabel="Disconnect"
        destructive
        loading={disconnect.isPending}
        error={disconnect.isError ? refusalWords(disconnect.error) : null}
        onCancel={() => {
          setAsking(false);
        }}
        onConfirm={() => {
          disconnect.mutate(undefined, {
            onSuccess: () => {
              setAsking(false);
            },
          });
        }}
      >
        The router deletes this Mac's tunnel, and 10db removes its secrets from the Keychain. Review
        links stop working until you connect again.
      </ConfirmModal>
    </SettingsCard>
  );
}

/**
 * Settings › Remote Access › Review Links: Connect This Mac, then Test and Disconnect. The three writes are
 * the 10db window's alone, so a 403 says where to connect from. The e2e shows only a refusal made before
 * anything is sent: a real Connect would write the login Keychain.
 */
export function ReviewLinksCard() {
  const router = useReviewRouter();
  const status = router.data;
  return (
    <Box role="group" aria-label={TITLE}>
      {router.isError ? (
        <Text size="sm" c="red">
          {router.error.message}
        </Text>
      ) : status === undefined ? null : status.state === ReviewRouterState.Connected ? (
        <Connected status={status} />
      ) : (
        <NotConnected refusal={status.refusal} />
      )}
    </Box>
  );
}
