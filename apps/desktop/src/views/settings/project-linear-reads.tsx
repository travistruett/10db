import type {
  LinearReadCheckDto,
  LinearReadConnection,
  LinearReadState,
  ProjectId,
} from '@10db/contracts';
import {
  Alert,
  Badge,
  Button,
  Group,
  PasswordInput,
  Select,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useState } from 'react';
import { useLinearReadActions, useLinearReads } from '../../daemon/linear-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { RaisedPanel } from '../../shell/raised-panel';
import { SettingsCard } from './setting-row';

function connectionLabel(connection: LinearReadConnection): string {
  return `${connection.workspaceName} · ${connection.viewerName}`;
}

function stateGroups(states: readonly LinearReadState[]): {
  readonly type: string;
  readonly states: readonly LinearReadState[];
}[] {
  const groups = new Map<string, LinearReadState[]>();
  for (const state of [...states].sort((left, right) => left.position - right.position)) {
    const group = groups.get(state.type) ?? [];
    group.push(state);
    groups.set(state.type, group);
  }
  return [...groups].map(([type, grouped]) => ({ type, states: grouped }));
}

/** Settings › This Project › Linear: a project-opted read credential and its factual live check. */
export function ProjectLinearReads({ projectId }: { readonly projectId: ProjectId }) {
  const reads = useLinearReads(projectId);
  const actions = useLinearReadActions(projectId);
  const [apiKey, setApiKey] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [checked, setChecked] = useState<LinearReadCheckDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  if (reads.isError)
    return (
      <Alert color="red" title="Couldn't read the Linear connection">
        {reads.error.message}
      </Alert>
    );
  if (reads.data === undefined)
    return (
      <PageLoading shape={PageLoadingShape.Cards} rows={1} label="Reading the Linear connection" />
    );

  const saved = reads.data;
  const currentCheck = checked?.revision === saved.revision ? checked : null;
  const otherConnections = saved.connections.filter(
    (connection) => connection.id !== saved.current?.id,
  );
  const runSave = async (
    input:
      | { readonly action: 'connect'; readonly apiKey: string }
      | { readonly action: 'select'; readonly connectionId: string }
      | { readonly action: 'disconnect' },
  ): Promise<void> => {
    setSaving(true);
    setError(null);
    setChecked(null);
    try {
      await actions.save({ revision: saved.revision, ...input });
      setApiKey('');
      setSelected(null);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'The Linear connection could not be saved.',
      );
      await reads.refetch();
    } finally {
      setSaving(false);
    }
  };
  const check = async (): Promise<void> => {
    setChecking(true);
    setError(null);
    setChecked(null);
    try {
      const result = await actions.check(saved.revision);
      if (result !== null) setChecked(result);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Linear could not be checked.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <SettingsCard title="Direct Linear Reads">
      <Stack gap="sm">
        <Text size="sm">
          Add a team-limited Read key. 10db can check only teams and issues that key can see;
          missing issues say nothing about blockers or readiness.
        </Text>
        <Text size="xs" c="dimmed">
          Issue updates, imports and status moves still use the project&apos;s Linear MCP
          connection. This key gives 10db named read-only checks and build snapshots only.
        </Text>

        {saved.current === null ? (
          <Text size="sm" c="dimmed">
            No direct read connection is selected.
          </Text>
        ) : (
          <Group justify="space-between" align="flex-start">
            <div>
              <Group gap="xs">
                <Text size="sm" fw={600}>
                  {saved.current.workspaceName}
                </Text>
                <Badge size="sm" variant="light" color={currentCheck === null ? 'gray' : 'teal'}>
                  {currentCheck === null ? 'Saved' : 'Checked'}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed">
                Viewer: {saved.current.viewerName}
              </Text>
            </div>
            <Group gap="xs">
              <Button
                size="compact-sm"
                variant="default"
                loading={checking}
                disabled={saving}
                onClick={() => void check()}
              >
                Check Read Access
              </Button>
              <Button
                size="compact-sm"
                variant="default"
                color="red"
                loading={saving}
                disabled={checking}
                onClick={() => void runSave({ action: 'disconnect' })}
              >
                Disconnect
              </Button>
            </Group>
          </Group>
        )}

        <Group align="flex-end" wrap="nowrap">
          <PasswordInput
            label={saved.current === null ? 'Linear Read key' : 'Replace with a new Read key'}
            placeholder="lin_api_…"
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.currentTarget.value);
            }}
            autoComplete="off"
            flex={1}
          />
          <Button
            size="compact-sm"
            loading={saving}
            disabled={apiKey.trim() === '' || checking}
            onClick={() => void runSave({ action: 'connect', apiKey })}
          >
            {saved.current === null ? 'Add Key' : 'Replace Key'}
          </Button>
        </Group>

        {otherConnections.length === 0 ? null : (
          <Group align="flex-end" wrap="nowrap">
            <Select
              label="Use an existing connection"
              placeholder="Choose workspace and viewer"
              data={otherConnections.map((connection) => ({
                value: connection.id,
                label: connectionLabel(connection),
              }))}
              value={selected}
              onChange={setSelected}
              flex={1}
            />
            <Button
              size="compact-sm"
              variant="default"
              loading={saving}
              disabled={selected === null || checking}
              onClick={() => {
                if (selected !== null) void runSave({ action: 'select', connectionId: selected });
              }}
            >
              Use Connection
            </Button>
          </Group>
        )}

        {error === null ? null : (
          <Alert color="red" title="Linear read failed">
            {error}
          </Alert>
        )}

        {currentCheck === null ? null : (
          <Stack gap="md">
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                Visible workflows
              </Text>
              {currentCheck.teams.map((team) => (
                <Stack key={team.id} gap={2}>
                  <Text size="sm" fw={500}>
                    {team.name}
                  </Text>
                  {stateGroups(team.states).map((group) => (
                    <Text key={group.type} size="xs" c="dimmed">
                      {group.type}: {group.states.map((state) => state.name).join(' → ')}
                    </Text>
                  ))}
                </Stack>
              ))}
            </Stack>
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                Linked issues
              </Text>
              <RaisedPanel>
                <Table.ScrollContainer minWidth={520}>
                  <Table>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Task link</Table.Th>
                        <Table.Th>Live issue</Table.Th>
                        <Table.Th>Current state</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {currentCheck.links.map((link) => (
                        <Table.Tr key={link.taskId}>
                          <Table.Td>{link.key}</Table.Td>
                          <Table.Td>{link.issue?.identifier ?? 'Missing'}</Table.Td>
                          <Table.Td>{link.issue?.state.name ?? 'Unknown'}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </RaisedPanel>
              <Text size="xs" c="dimmed">
                {currentCheck.links.filter((link) => link.issue === null).length} missing. A missing
                issue may be outside this key&apos;s teams; it is not evidence that work is clear or
                blocked.
              </Text>
            </Stack>
          </Stack>
        )}
      </Stack>
    </SettingsCard>
  );
}
