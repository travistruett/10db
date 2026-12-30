import {
  type PutSharingBody,
  SharingState,
  SharingStep,
  SharingStepStatus,
  type SharingStatusDto,
  type SharingStepDto,
} from '@10db/contracts';
import { Anchor, Box, Button, Group, NumberInput, Stack, Text, TextInput } from '@mantine/core';
import { IconCheck, IconCircle, IconClock, IconExternalLink, IconX } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { openWebLink } from '../../desktop/tauri';
import { showPageNotOpened } from '../../shell/page-not-opened';
import {
  useRequestCertificate,
  useSetSharing,
  useSharingPolled,
} from '../../daemon/sharing-queries';
import { EmptyState } from '../../shell/empty-state';
import { usePageGuide } from '../../shell/page-guide';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { SharingIcon } from '../../shell/sharing-indicator';
import { useRemoteHost } from '../../hosts/remote-host';
import { CopyName } from '../board/copy-name';
import { AlwaysOnHostCard } from './always-on-host-card';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { AfterRestartCard, StayOnCard } from './host-power-cards';
import { REMOTE_ACCESS_GUIDE, RemoteAccessGuide } from './remote-access-guide';
import { ReviewLinksCard } from './review-links-card';
import { ReviewLinksTable } from './review-links-table';
import { SettingsSectionKey } from './sections';
import { SettingRow, SettingsCard } from './setting-row';
import { SettingsPageHeader } from './settings-page';

const TAILSCALE_DOWNLOAD_URL = 'https://tailscale.com/download';
const TAILSCALE_DNS_URL = 'https://login.tailscale.com/admin/dns';

/** With no Tailscale to read there is nothing to set up yet: the page teaches instead, and offers the download. */
function NeedsTailscale({ onGuide }: { readonly onGuide: () => void }) {
  return (
    <EmptyState
      icon={SharingIcon}
      title="Remote Access needs Tailscale"
      action={{
        label: 'Get Tailscale',
        icon: IconExternalLink,
        emphasis: 'filled',
        onClick: () => {
          openWebLink(TAILSCALE_DOWNLOAD_URL).catch(() => {
            showPageNotOpened(TAILSCALE_DOWNLOAD_URL);
          });
        },
      }}
      extra={
        <Button variant="default" onClick={onGuide}>
          {REMOTE_ACCESS_GUIDE}
        </Button>
      }
    >
      A free private network between your own devices. Install it on this Mac and your phone, and
      10db finds it on its own.
    </EmptyState>
  );
}

function StepMark({ status }: { readonly status: SharingStepStatus }) {
  switch (status) {
    case SharingStepStatus.Ok:
      return <IconCheck size={18} color="var(--mantine-color-green-6)" aria-label="Done" />;
    case SharingStepStatus.Failed:
      return <IconX size={18} color="var(--mantine-color-red-6)" aria-label="Needs attention" />;
    case SharingStepStatus.Waiting:
      return <IconClock size={18} color="var(--mantine-color-yellow-6)" aria-label="Waiting" />;
    case SharingStepStatus.Todo:
      return <IconCircle size={18} color="var(--mantine-color-dimmed)" aria-label="Not yet" />;
  }
}

const PUBLIC_LOG_LINE =
  'Each certificate writes this name to public certificate logs. Rename this Mac first if the name says who you are.';

/** One checklist row: its mark, its title, its sub lines and what fixes it. */
function StepRow({
  step,
  title,
  lines = [],
  children,
}: {
  readonly step: SharingStepDto;
  readonly title: string;
  readonly lines?: readonly (string | null)[];
  readonly children?: ReactNode;
}) {
  return (
    <Group align="flex-start" wrap="nowrap" gap="sm" px="md" py="sm" data-step={step.step}>
      <Box
        h="calc(var(--mantine-font-size-sm) * var(--mantine-line-height-sm))"
        style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}
      >
        <StepMark status={step.status} />
      </Box>
      <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" fw={500}>
          {title}
        </Text>
        {lines.map((line) =>
          line === null ? null : (
            <Text key={line} size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
              {line}
            </Text>
          ),
        )}
        {children === undefined ? null : <Box mt="xs">{children}</Box>}
      </Stack>
    </Group>
  );
}

const failed = (step: SharingStepDto) => step.status === SharingStepStatus.Failed;

/** The title and lines for each step that is not the certificate or sharing step. */
function PlainStep({
  step,
  status,
}: {
  readonly step: SharingStepDto;
  readonly status: SharingStatusDto;
}) {
  switch (step.step) {
    case SharingStep.Installed:
      return <StepRow step={step} title="Tailscale is installed" lines={[step.detail]} />;
    case SharingStep.Connected:
      return failed(step) ? (
        <StepRow step={step} title="Open Tailscale and connect" lines={[step.error]} />
      ) : (
        <StepRow
          step={step}
          title={status.login === null ? 'Connected' : `Connected as ${status.login}`}
          lines={[status.fqdn]}
        />
      );
    case SharingStep.Untagged:
      return failed(step) ? (
        <StepRow
          step={step}
          title="This Mac is tagged"
          lines={[
            'A tagged Mac gets no identity headers. Untag it in the Tailscale admin console.',
          ]}
        />
      ) : (
        <StepRow
          step={step}
          title="This Mac isn't tagged"
          lines={[
            "A tagged Mac gets no identity headers, so 10db couldn't tell your devices from someone else's.",
          ]}
        />
      );
    case SharingStep.Https:
      return failed(step) ? (
        <StepRow step={step} title="Turn on HTTPS" lines={[step.error, publicName(status)]}>
          <DnsLink />
        </StepRow>
      ) : (
        <StepRow step={step} title="HTTPS is on for your tailnet" lines={[]} />
      );
    case SharingStep.Certificate:
    case SharingStep.Shared:
      return null;
  }
}

function DnsLink() {
  return (
    <div>
      <Button
        size="compact-sm"
        variant="default"
        onClick={() => {
          openWebLink(TAILSCALE_DNS_URL).catch(() => {
            showPageNotOpened(TAILSCALE_DNS_URL);
          });
        }}
      >
        Open DNS Settings
      </Button>
    </div>
  );
}

/** The name-is-public line; a certificate that already exists says so instead. */
function publicName(status: SharingStatusDto): string | null {
  if (status.fqdn === null) return null;
  const name = status.fqdn.split('.')[0] ?? status.fqdn;
  return status.certificateExists
    ? `A certificate for ${name} already exists, so this name is already in public certificate logs.`
    : `${name}: ${PUBLIC_LOG_LINE}`;
}

function CertificateStep({
  step,
  status,
}: {
  readonly step: SharingStepDto;
  readonly status: SharingStatusDto;
}) {
  const request = useRequestCertificate();
  const earlier = status.steps.filter((s) => s.step !== SharingStep.Certificate);
  const ready = earlier
    .filter((s) => s.step !== SharingStep.Shared)
    .every((s) => s.status === SharingStepStatus.Ok);
  if (step.status === SharingStepStatus.Ok) {
    return <StepRow step={step} title="Certificate issued" lines={[step.detail]} />;
  }
  if (!status.certificateRequested && !status.certificateExists) {
    return (
      <StepRow step={step} title="Get a certificate for this Mac" lines={[publicName(status)]}>
        <Group gap="sm">
          <Button
            size="compact-sm"
            disabled={!ready}
            loading={request.isPending}
            onClick={() => {
              request.mutate();
            }}
          >
            Get Certificate
          </Button>
          {request.isError ? (
            <Text size="xs" c="red">
              {request.error.message}
            </Text>
          ) : null}
        </Group>
      </StepRow>
    );
  }
  return (
    <StepRow
      step={step}
      title={step.status === SharingStepStatus.Todo ? 'Certificate' : 'Getting a certificate…'}
      lines={[
        'The first one can take about ten minutes. 10db keeps checking, about once a minute.',
        step.error === null ? null : `Last try: ${step.error}`,
      ]}
    >
      <DnsLink />
    </StepRow>
  );
}

const PORT_MIN = 1024;
const PORT_MAX = 65535;

const isPort = (port: number | null): port is number =>
  port !== null && port >= PORT_MIN && port <= PORT_MAX;

const PORT_RANGE = `Enter a port from ${String(PORT_MIN)} to ${String(PORT_MAX)}.`;

function PortInput({
  label,
  hideLabel = false,
  port,
  onPort,
  onEnter,
}: {
  readonly label: string;
  /** The row beside the field already says its name. */
  readonly hideLabel?: boolean;
  readonly port: number | null;
  readonly onPort: (port: number | null) => void;
  readonly onEnter: () => void;
}) {
  return (
    <NumberInput
      {...(hideLabel ? { 'aria-label': label } : { label })}
      size="xs"
      w={hideLabel ? 80 : 110}
      min={PORT_MIN}
      max={PORT_MAX}
      clampBehavior="none"
      hideControls
      allowDecimal={false}
      value={port ?? ''}
      onChange={(value) => {
        onPort(typeof value === 'number' ? value : null);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onEnter();
      }}
    />
  );
}

/** The checklist's last step: the port to share on, Share, and what the daemon refused with. */
function SharePort({
  status,
  disabled,
}: {
  readonly status: SharingStatusDto;
  readonly disabled: boolean;
}) {
  const set = useSetSharing();
  const [port, setPort] = useState<number | null>(status.port);
  const off = disabled || !isPort(port);
  const share = () => {
    if (!off) set.mutate({ enabled: true, port });
  };
  return (
    <Stack gap={4}>
      <Group gap="sm" align="flex-end">
        <PortInput label="Port" port={port} onPort={setPort} onEnter={share} />
        <Button size="xs" disabled={off} loading={set.isPending} onClick={share}>
          Share
        </Button>
      </Group>
      {isPort(port) ? null : (
        <Text size="xs" c="dimmed">
          {PORT_RANGE}
        </Text>
      )}
      {set.isError ? (
        <Text size="xs" c="red">
          {set.error.message}
        </Text>
      ) : null}
      {status.portHolder === null ? null : (
        <Text size="xs" c="dimmed">
          {`Port ${String(status.port)} is in use by ${status.portHolder}.`}
        </Text>
      )}
    </Stack>
  );
}

/** A port in use, in its row's control column. Change shows once a different one is typed, to the field's left so the field stays put. */
function PortField({
  label,
  current,
  toBody,
  note,
}: {
  readonly label: string;
  readonly current: number;
  /** What Change sends: each port changes on its own. */
  readonly toBody: (port: number) => PutSharingBody;
  /** What a different port costs, said before Change is pressed. */
  readonly note?: string;
}) {
  const set = useSetSharing();
  const [port, setPort] = useState<number | null>(current);
  const edited = port !== current;
  const change = () => {
    if (edited && isPort(port)) set.mutate(toBody(port));
  };
  const line = !edited ? null : isPort(port) ? (note ?? null) : PORT_RANGE;
  return (
    <>
      <Group gap="xs" justify="flex-end" wrap="nowrap">
        {edited ? (
          <Button
            size="xs"
            variant="default"
            disabled={!isPort(port)}
            loading={set.isPending}
            onClick={change}
          >
            Change
          </Button>
        ) : null}
        <PortInput label={label} hideLabel port={port} onPort={setPort} onEnter={change} />
      </Group>
      {line === null ? null : (
        <Text size="xs" c="dimmed" ta="right" mt={4}>
          {line}
        </Text>
      )}
      {set.isError ? (
        <Text size="xs" c="red" ta="right" mt={4}>
          {set.error.message}
        </Text>
      ) : null}
    </>
  );
}

function StopSharing() {
  const set = useSetSharing();
  return (
    <Stack gap={2} align="flex-end">
      <Button
        variant="default"
        loading={set.isPending}
        onClick={() => {
          set.mutate({ enabled: false });
        }}
      >
        Stop Sharing
      </Button>
      {set.isError ? (
        <Text size="xs" c="red">
          {set.error.message}
        </Text>
      ) : null}
    </Stack>
  );
}

function Checklist({ status }: { readonly status: SharingStatusDto }) {
  const shared = status.steps.find((s) => s.step === SharingStep.Shared);
  const beforeShare = status.steps.filter((s) => s.step !== SharingStep.Shared);
  const allOk = beforeShare.every((s) => s.status === SharingStepStatus.Ok);
  return (
    <SettingsCard>
      {beforeShare.map((step) =>
        step.step === SharingStep.Certificate ? (
          <CertificateStep key={step.step} step={step} status={status} />
        ) : (
          <PlainStep key={step.step} step={step} status={status} />
        ),
      )}
      {shared === undefined ? null : (
        <StepRow
          step={shared}
          title="Share on your tailnet"
          lines={[allOk ? null : 'Waits for the certificate.', shared.error]}
        >
          <SharePort status={status} disabled={!allOk} />
        </StepRow>
      )}
    </SettingsCard>
  );
}

/** Shared: the address to open, and under it what it runs on. Every step passed, or this would be the checklist. */
function ReadyView({ status }: { readonly status: SharingStatusDto }) {
  const [details, setDetails] = useState(false);
  const { pages, portHolder } = status;
  return (
    <SettingsCard>
      {status.url === null ? null : (
        <SettingRow
          label="Address"
          description="Opens 10db on your phone or another Mac. Nothing outside your tailnet can reach it."
          stacked
          below={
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
              {details ? 'Hide Details' : 'Connection and Ports'}
            </Anchor>
          }
        >
          <TextInput
            aria-label="Address"
            readOnly
            value={status.url}
            styles={{
              input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 13 },
            }}
            rightSection={<CopyName name={status.url} what="address" />}
            onFocus={(event) => {
              event.currentTarget.select();
            }}
          />
        </SettingRow>
      )}
      {details ? (
        <SettingRow label="Tailscale" description={`Signed in as ${status.login ?? 'you'}.`}>
          <Group justify="flex-end">
            <ConnectionStatus tone={ConnectionTone.Works} label="Connected" />
          </Group>
        </SettingRow>
      ) : null}
      {details ? (
        <SettingRow
          label="Port"
          description={
            portHolder === null
              ? 'Where 10db answers your devices.'
              : `Port ${String(status.port)} is in use by ${portHolder}.`
          }
        >
          <PortField
            // Keyed on the port so the field starts from the saved one.
            key={status.port}
            label="Port"
            current={status.port}
            toBody={(port) => ({ enabled: true, port })}
            note="Your devices will need the new address."
          />
        </SettingRow>
      ) : null}
      {details ? (
        <SettingRow
          label="Preview Port"
          description={
            pages.error === null ? (
              "Where your projects' own apps open."
            ) : (
              <Text span inherit c="red" style={{ overflowWrap: 'anywhere' }}>
                {`${pages.error} 10db itself is still shared.`}
              </Text>
            )
          }
        >
          <PortField
            key={pages.port}
            label="Preview Port"
            current={pages.port}
            toBody={(pagesPort) => ({ enabled: true, pagesPort })}
          />
        </SettingRow>
      ) : null}
    </SettingsCard>
  );
}

/**
 * Settings › Remote Access: Tailscale's steps read live, then Share, and Stop Sharing in the header while it is on;
 * below them, in every state, the Always-On Host list, Open at Login, Stay Reachable, what the Mac does after a
 * restart, and review links.
 * Whether it is shared is the frame's sharing icon's to say, so the page draws no state of its own. A paired device
 * (the phone, or a window showing another Mac) gets a line in place of the steps and Share: it reaches the Mac through
 * them, so turning one off there would cut it off.
 */
export function RemoteAccessSection() {
  const host = useRemoteHost();
  return host === null ? <RemoteAccessHere /> : <RemoteAccessOnHost name={host.name} />;
}

/** The Mac's own settings, below the steps that share it. */
function HostCards({ status }: { readonly status: SharingStatusDto }) {
  return (
    <>
      <AlwaysOnHostCard status={status} />
      <StayOnCard status={status} />
      <AfterRestartCard />
    </>
  );
}

function RemoteAccessOnHost({ name }: { readonly name: string }) {
  const sharing = useSharingPolled();
  const status = sharing.data;
  return (
    <Stack gap="md">
      <SettingsPageHeader sectionKey={SettingsSectionKey.RemoteAccess} />
      <Text size="sm">
        {`These are ${name}'s settings. Stop Sharing and the port are set in 10db there: changing either from here would cut this device off.`}
      </Text>
      {status !== undefined ? (
        <HostCards status={status} />
      ) : sharing.isError ? (
        <Text size="sm" c="red">
          {sharing.error.message}
        </Text>
      ) : (
        <PageLoading shape={PageLoadingShape.Cards} rows={1} label="Reading Remote Access" />
      )}
      <ReviewLinksCard />
      <ReviewLinksTable />
    </Stack>
  );
}

function RemoteAccessHere() {
  const sharing = useSharingPolled();
  const status = sharing.data;
  const guide = usePageGuide(REMOTE_ACCESS_GUIDE);
  const missing = status?.steps.length === 0;
  return (
    <Stack gap="md">
      <SettingsPageHeader
        sectionKey={SettingsSectionKey.RemoteAccess}
        // While Tailscale is missing, the empty state offers the guide.
        {...(missing ? {} : { guide: guide.opener })}
        {...(status?.enabled === true ? { actions: <StopSharing /> } : {})}
      />
      {status === undefined && !sharing.isError ? (
        <PageLoading shape={PageLoadingShape.Cards} rows={1} label="Reading Tailscale" />
      ) : null}
      {sharing.isError ? (
        <Text size="sm" c="red">
          {sharing.error.message}
        </Text>
      ) : null}
      {status === undefined ? null : missing ? (
        <NeedsTailscale onGuide={guide.opener.onOpen} />
      ) : status.state === SharingState.Ready ? (
        <ReadyView status={status} />
      ) : (
        <Checklist key={status.port} status={status} />
      )}
      {/* Set before Share too, even before Tailscale is installed, so the host lists everything it lacks. */}
      {status === undefined ? null : <HostCards status={status} />}
      <ReviewLinksCard />
      <ReviewLinksTable />
      <RemoteAccessGuide guide={guide} />
    </Stack>
  );
}
