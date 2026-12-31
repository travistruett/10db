import { ReviewRouterState, ReviewRouterStatusDto, ReviewTunnelState } from '@10db/contracts';
import { Anchor, Box, Button, Group, Stack, Text } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { readJson } from '../../daemon/client';
import { useDaemon } from '../../daemon/provider';
import {
  reviewRouterKeys,
  useReviewRouter,
  useReviewRouterBuild,
} from '../../daemon/review-link-queries';
import { isRunning, useRouterSetup } from '../../daemon/router-setup-queries';
import { useMacName, useRemoteHost } from '../../hosts/remote-host';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { ReviewLinksSetup } from './review-links-setup';
import { OlderRouterLine, TestResult, useRoadTest } from './review-road-test';
import { SettingRow, SettingsCard } from './setting-row';

const TITLE = 'Review Links';
const WHAT =
  'Send someone a link to your app. It opens on their own phone or computer, and their notes come to your Inbox.';

function useDisconnect() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () =>
      readJson(await client['review-router'].$delete(), ReviewRouterStatusDto),
    onSuccess: (status) => queryClient.setQueryData(reviewRouterKeys.all, status),
  });
}

const TUNNEL_WORDS = {
  [ReviewTunnelState.Stopped]: 'Off until you share a link',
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

function NotConnected({
  refusal,
  onSetUp,
}: {
  readonly refusal: string | null;
  readonly onSetUp: () => void;
}) {
  const host = useRemoteHost();
  const step = useRouterSetup().data?.step;
  const running = step !== undefined && isRunning(step);
  return (
    <SettingsCard title={TITLE} description={WHAT}>
      <SettingRow
        label={running ? 'Setting up' : 'Not set up yet'}
        description={
          running
            ? 'Open the setup to see what is left.'
            : (refusal ??
              (host === null
                ? 'It takes one sign-in to Cloudflare. The setup shows what you need before anything starts.'
                : `It takes one sign-in to Cloudflare, in 10db on ${host.name}. With an address and a setup key, connect from here.`))
        }
      >
        <Group justify="flex-end">
          <Button onClick={onSetUp}>{running ? 'Show Setup' : 'Set Up Review Links'}</Button>
        </Group>
      </SettingRow>
    </SettingsCard>
  );
}

/** Which router links go through, on the card itself: one the builder didn't set up has to be seen without asking. */
function routerHost(address: string | null): string {
  return address === null ? 'your link service' : address.replace(/^https:\/\//, '');
}

function Connected({ status }: { readonly status: ReviewRouterStatusDto }) {
  const host = useRemoteHost();
  const mac = useMacName();
  const test = useRoadTest();
  const older = useReviewRouterBuild().data?.older === true;
  const disconnect = useDisconnect();
  const navigate = useNavigate();
  const [details, setDetails] = useState(false);
  const [asking, setAsking] = useState(false);
  const result = test.data ?? status.lastTest;
  const works = status.refusal === null && result?.failure == null;
  return (
    <>
      <SettingsCard title={TITLE} description={WHAT}>
        <SettingRow
          label={works ? 'Ready to share' : 'Links may not open'}
          description={`${
            works
              ? 'Open a page in the UI Workbench and choose Share for Review.'
              : 'Open Details to see what is wrong and test it again.'
          } Links go through ${routerHost(status.address)}.`}
          below={
            <Stack gap={4} align="flex-start">
              {older ? <OlderRouterLine /> : null}
              <Anchor
                size="xs"
                c="dimmed"
                component="button"
                type="button"
                aria-expanded={details}
                onClick={() => {
                  setDetails(!details);
                }}
              >
                {details ? 'Hide Details' : 'Details, Test and Disconnect'}
              </Anchor>
            </Stack>
          }
        >
          <Group justify="flex-end" gap="sm" wrap="nowrap">
            <ConnectionStatus
              tone={works ? ConnectionTone.Works : ConnectionTone.NeedsYou}
              label={works ? 'Connected' : 'Needs a look'}
            />
            <Button size="xs" variant="default" onClick={() => void navigate({ to: '/workbench' })}>
              Open Workbench
            </Button>
          </Group>
        </SettingRow>
        {details ? (
          <SettingRow
            label="Link Service"
            description="The program in your Cloudflare account that every link goes through."
          >
            <Text size="sm" ff="monospace" style={{ overflowWrap: 'anywhere' }}>
              {status.address}
            </Text>
          </SettingRow>
        ) : null}
        {details ? (
          <SettingRow
            label={host?.name ?? 'This Mac'}
            searchTerms={['This Mac']}
            description={`The name the link service knows ${mac} by.`}
          >
            <Text size="sm" ff="monospace">
              {status.install}
            </Text>
          </SettingRow>
        ) : null}
        {details ? (
          <SettingRow
            label="Tunnel"
            description={status.refusal ?? `The private connection that links use to reach ${mac}.`}
          >
            <ConnectionStatus
              tone={tunnelTone(status.tunnel)}
              label={TUNNEL_WORDS[status.tunnel]}
            />
          </SettingRow>
        ) : null}
        {details ? (
          <SettingRow
            label="Test"
            description={`Checks that a link can reach ${mac}.`}
            below={
              test.isPending ? (
                <Text size="xs" c="dimmed">
                  Waiting for an answer. Right after setup, Cloudflare can take up to 5 minutes, and
                  each test waits one.
                </Text>
              ) : test.isError ? (
                <Text size="xs" c="red">
                  {test.error.message}
                </Text>
              ) : result === null ? null : (
                <TestResult result={result} />
              )
            }
          >
            <Group justify="flex-end" gap="sm">
              <Button
                size="xs"
                variant="default"
                loading={test.isPending}
                onClick={() => {
                  test.mutate();
                }}
              >
                Test
              </Button>
              <Button
                size="xs"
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
        ) : null}
      </SettingsCard>
      <ConfirmModal
        opened={asking}
        title={host === null ? 'Disconnect This Mac?' : `Disconnect ${host.name}?`}
        confirmLabel="Disconnect"
        destructive
        loading={disconnect.isPending}
        error={disconnect.isError ? disconnect.error.message : null}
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
        {`Your link service deletes ${mac}'s tunnel, and 10db removes its secrets from the Keychain. Review links stop working until you connect again.`}
      </ConfirmModal>
    </>
  );
}

/**
 * Settings › Remote Access › Review Links: Set Up Review Links, then whether links work, with Test and
 * Disconnect under Details.
 */
export function ReviewLinksCard() {
  const router = useReviewRouter();
  const [settingUp, setSettingUp] = useState(false);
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
        <NotConnected
          refusal={status.refusal}
          onSetUp={() => {
            setSettingUp(true);
          }}
        />
      )}
      <ReviewLinksSetup
        opened={settingUp}
        onClose={() => {
          setSettingUp(false);
        }}
      />
    </Box>
  );
}
