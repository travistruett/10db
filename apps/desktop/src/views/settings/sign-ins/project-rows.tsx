import {
  FigmaVia,
  LinearVia,
  type FigmaSignInRowDto,
  type LinearSignInRowDto,
  type ProjectDto,
} from '@10db/contracts';
import { Button, Divider, Group, Select, Stack, Switch, Text } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { ConnectionStatus, ConnectionTone } from '../connection-status';
import { linearConnection } from '../linear-connection';
import { SettingsSectionKey } from '../sections';
import { useSelectedProject } from '../../../shell/selected-project';
import { ConnectServiceButton } from './connect-service-button';
import { useLinearReads } from '../../../daemon/linear-queries';
import { useSlackStatus } from '../../../daemon/people';
import { ConfirmModal } from '../../../shell/confirm-modal';
import {
  figmaNeedsConnect,
  linearNeedsConnect,
  useProjectIntegrations,
  useSetLinearReporter,
  useSetProjectIntegrations,
} from '../../../daemon/sign-in-queries';

/** One project on an integration's card, on one line: its name on the left, what it has on the right. */
export function ProjectRow({
  name,
  control,
  children,
}: {
  readonly name: string;
  readonly control?: ReactNode;
  /** Under the line, for a failure only. */
  readonly children?: ReactNode;
}) {
  return (
    <Stack gap={2}>
      <Group justify="space-between" wrap="nowrap" mih={36}>
        <Text size="sm" fw={500}>
          {name}
        </Text>
        {control}
      </Group>
      {children}
    </Stack>
  );
}

/** The projects of a card: a thin divider, an optional heading saying what the rows choose, then one row each. */
export function ProjectRows({
  heading,
  children,
}: {
  readonly heading?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Stack gap={0}>
      <Divider mb={heading === undefined ? 4 : 'sm'} />
      {heading}
      {children}
    </Stack>
  );
}

const SLACK_OFF = 'off';

/** A project's Slack: the signed-in workspace its questions go through, or Off. */
export function SlackProjectRow({ project }: { readonly project: ProjectDto }) {
  const integrations = useProjectIntegrations(project.id);
  const save = useSetProjectIntegrations(project.id);
  const status = useSlackStatus();
  // The workspace a pending change would move the project to; null is Off.
  const [asked, setAsked] = useState<{ readonly teamId: string | null } | null>(null);
  const slack = integrations.data?.slack;
  const workspaces = status.data?.workspaces ?? [];
  const change = (teamId: string | null) => {
    save.mutate({ slack: { teamId } });
  };
  return (
    <ProjectRow
      name={project.name}
      control={
        slack === undefined ? undefined : (
          <Select
            aria-label={`Slack for ${project.name}`}
            size="xs"
            w={180}
            allowDeselect={false}
            disabled={save.isPending}
            data={[
              ...workspaces.map((w) => ({ value: w.teamId, label: w.teamName })),
              { value: SLACK_OFF, label: 'Off' },
            ]}
            value={slack.teamId ?? SLACK_OFF}
            onChange={(value) => {
              if (value === null) return;
              const teamId = value === SLACK_OFF ? null : value;
              if (teamId === slack.teamId) return;
              // Decided on a fresh count: a question may have gone out since the page last read it.
              void integrations.refetch().then((fresh) => {
                if ((fresh.data?.slack.out ?? slack.out) > 0) setAsked({ teamId });
                else change(teamId);
              });
            }}
          />
        )
      }
    >
      {save.isError ? (
        <Text size="xs" c="red">
          {save.error.message}
        </Text>
      ) : null}
      <ConfirmModal
        opened={asked !== null}
        title={`Change Slack for ${project.name}?`}
        confirmLabel={asked?.teamId === null ? 'Turn Off' : 'Change'}
        onCancel={() => {
          setAsked(null);
        }}
        onConfirm={() => {
          if (asked !== null) change(asked.teamId);
          setAsked(null);
        }}
      >
        {slack?.out ?? 0} {slack?.out === 1 ? 'question' : 'questions'} out in{' '}
        {slack?.teamName == null ? 'Slack' : `${slack.teamName}'s Slack`} come back to you.
      </ConfirmModal>
    </ProjectRow>
  );
}

/**
 * Connect Linear for a project's account. A Codex account's Linear turns on in the daemon when its sign-in ends;
 * a Claude Code sign-in is the builder's, so the project's turns on once they say it's done.
 */
export function ConnectLinearButton({
  project,
  row,
  onStarted,
  onFinished,
}: {
  readonly project: ProjectDto;
  readonly row: LinearSignInRowDto;
  readonly onStarted: () => void;
  readonly onFinished: () => void;
}) {
  const integrations = useProjectIntegrations(project.id);
  const save = useSetLinearReporter(project.id);
  const linear = integrations.data?.linear;
  return (
    <ConnectServiceButton
      service="linear"
      projectId={project.id}
      accountId={row.accountId}
      serverKey={row.serverKey}
      signedIn={row.signedIn}
      onConnected={() => {
        if (linear?.on === false) save.mutate({ on: true, note: linear.note });
      }}
      onStarted={onStarted}
      onFinished={() => {
        onFinished();
        void integrations.refetch();
      }}
    />
  );
}

/**
 * A project's Linear on Integrations: how it connects (its API key's workspace, or its agent account's MCP
 * sign-in) and its switch, which covers reads and updates. With neither, Connect opens the project's Linear page.
 */
export function LinearProjectRow({
  project,
  row,
}: {
  readonly project: ProjectDto;
  /** The project's account's way to Linear. */
  readonly row: LinearSignInRowDto | undefined;
}) {
  const integrations = useProjectIntegrations(project.id);
  const save = useSetLinearReporter(project.id);
  const reads = useLinearReads(project.id);
  const { select } = useSelectedProject();
  const navigate = useNavigate();
  const linear = integrations.data?.linear;
  if (linear === undefined || reads.isPending) return <ProjectRow name={project.name} />;
  // One whose key couldn't be read is a maybe: no Connect.
  const keyed = reads.data === undefined || reads.data.current !== null || reads.data.unavailable;
  if (!keyed && row !== undefined && linearNeedsConnect(row))
    return (
      <ProjectRow
        name={project.name}
        control={
          <Button
            size="compact-sm"
            variant="default"
            aria-label={`Connect Linear for ${project.name}`}
            onClick={() => {
              select(project.id);
              void navigate({
                to: '/settings/$section',
                params: { section: SettingsSectionKey.Linear },
              });
            }}
          >
            Connect
          </Button>
        }
      />
    );
  const state = reads.data === undefined ? null : linearConnection(reads.data, row);
  return (
    <ProjectRow
      name={project.name}
      control={
        <Group gap="md" wrap="nowrap">
          {state === null || !linear.on ? null : (
            <ConnectionStatus tone={state.tone} label={state.label} />
          )}
          <Switch
            aria-label={`Linear for ${project.name}`}
            checked={linear.on}
            disabled={save.isPending}
            onChange={(event) => {
              save.mutate({ on: event.currentTarget.checked, note: linear.note });
            }}
          />
        </Group>
      }
    >
      {/* The switch already says off; only the reason Trust holds it back needs a line. */}
      {linear.blockedBy === null || !linear.on ? null : (
        <Text size="xs" c="dimmed">
          {linear.blockedBy}
        </Text>
      )}
      {save.isError ? (
        <Text size="xs" c="red">
          {save.error.message}
        </Text>
      ) : null}
    </ProjectRow>
  );
}

/**
 * A project's Linear sign-in on MCP Servers: Connect when its agent account has to sign in, else where it
 * stands. A project with its own API key needs no sign-in.
 */
export function LinearSignInRow({
  project,
  row,
}: {
  readonly project: ProjectDto;
  /** The project's account's way to Linear. */
  readonly row: LinearSignInRowDto | undefined;
}) {
  const reads = useLinearReads(project.id);
  const [connecting, setConnecting] = useState(false);
  if (reads.isPending || row === undefined) return <ProjectRow name={project.name} />;
  const data = reads.data;
  // A read that failed says nothing either way, so the row claims nothing and offers nothing.
  if (data === undefined) return <ProjectRow name={project.name} />;
  if (data.current !== null || data.unavailable)
    return (
      <ProjectRow
        name={project.name}
        control={
          <Text size="sm" c="dimmed">
            {data.unavailable ? 'Key needs replacing' : 'Uses its API key'}
          </Text>
        }
      />
    );
  if (linearNeedsConnect(row) || connecting)
    return (
      <ProjectRow
        name={project.name}
        control={
          <ConnectLinearButton
            project={project}
            row={row}
            onStarted={() => {
              setConnecting(true);
            }}
            onFinished={() => {
              setConnecting(false);
            }}
          />
        }
      />
    );
  const known =
    row.via === LinearVia.Connector || (row.via === LinearVia.Server && row.signedIn === true);
  return (
    <ProjectRow
      name={project.name}
      control={
        known ? (
          <ConnectionStatus
            tone={ConnectionTone.Works}
            label={row.via === LinearVia.Connector ? 'Through claude.ai' : 'Connected'}
          />
        ) : (
          <ConnectionStatus tone={ConnectionTone.Off} label="Not checked yet" />
        )
      }
    />
  );
}

/** A project's Figma: Connect Figma when its account has to connect, otherwise a quiet connected state. */
export function FigmaProjectRow({
  project,
  row,
}: {
  readonly project: ProjectDto;
  /** The project's account's way to Figma. */
  readonly row: FigmaSignInRowDto | undefined;
}) {
  const [connecting, setConnecting] = useState(false);
  if (row === undefined) return <ProjectRow name={project.name} />;
  if (figmaNeedsConnect(row) || connecting)
    return (
      <ProjectRow
        name={project.name}
        control={
          <ConnectServiceButton
            service="figma"
            projectId={project.id}
            accountId={row.accountId}
            serverKey={row.serverKey}
            signedIn={row.signedIn}
            onStarted={() => {
              setConnecting(true);
            }}
            onFinished={() => {
              setConnecting(false);
            }}
          />
        }
      />
    );
  const known =
    row.via === FigmaVia.Connector || (row.via === FigmaVia.Server && row.signedIn === true);
  return (
    <ProjectRow
      name={project.name}
      control={
        known ? (
          <ConnectionStatus
            tone={ConnectionTone.Works}
            label={row.via === FigmaVia.Connector ? 'Through claude.ai' : 'Connected'}
          />
        ) : (
          <ConnectionStatus tone={ConnectionTone.Off} label="Not checked yet" />
        )
      }
    />
  );
}
