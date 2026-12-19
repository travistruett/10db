import {
  LinearStatusType,
  type LinearReadCheckDto,
  type LinearReadConnection,
  type LinearReadState,
  type ProjectId,
} from '@10db/contracts';
import {
  Alert,
  Badge,
  Button,
  Group,
  List,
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
import { SettingsCardHeading } from './setting-row';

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
  const order = new Map<string, number>(
    Object.values(LinearStatusType).map((type, i) => [type, i]),
  );
  return [...groups]
    .sort(([a], [b]) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size))
    .map(([type, grouped]) => ({ type, states: grouped }));
}

/** Settings › This Project › Linear: a project-opted read credential and its factual live check. */
export function ProjectLinearReads({ projectId }: { readonly projectId: ProjectId }) {
  const reads = useLinearReads(projectId);
  const actions = useLinearReadActions(projectId);
  const [apiKey, setApiKey] = useState('');
  const [editing, setEditing] = useState(false);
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
  const missing = currentCheck?.links.filter((link) => link.issue === null).length ?? 0;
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
      setEditing(false);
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
    <Stack gap="sm">
      <SettingsCardHeading
        title="Read Issues With a Key"
        description="Optional. 10db reads linked issues itself instead of through the sign-in."
        help="Use this when reading through the sign-in is unreliable. Check Linked Issues compares each task's issue with the one in Linear, and changes neither."
      />
      <Stack gap="sm">
        {saved.unavailable ? (
          <Alert color="yellow" title="Saved connection unavailable">
            <Group justify="space-between">
              <Text size="sm">
                Replace the key below, or disconnect to read through the sign-in again.
              </Text>
              <Button
                size="compact-sm"
                variant="default"
                loading={saving}
                onClick={() => void runSave({ action: 'disconnect' })}
              >
                Disconnect
              </Button>
            </Group>
          </Alert>
        ) : null}
        {saved.current === null ? null : (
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
                {saved.current.viewerName}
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
                Check Linked Issues
              </Button>
              <Button
                size="compact-sm"
                variant="default"
                disabled={saving || checking}
                onClick={() => {
                  setEditing(!editing);
                  setApiKey('');
                  setSelected(null);
                  setError(null);
                }}
              >
                {editing ? 'Cancel' : 'Change'}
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

        {saved.current === null || editing ? (
          <Stack gap="xs">
            <List type="ordered" size="sm" spacing={4}>
              <List.Item>
                In Linear, open Settings → Account → Security &amp; Access and create a personal API
                key.
              </List.Item>
              <List.Item>
                Under Permissions, choose Only select permissions and tick <b>Read</b>. Leave Write,
                Create and update issues, Create comments and Admin off.
              </List.Item>
              <List.Item>Under Team access, pick this project’s teams.</List.Item>
            </List>
            <Text size="xs" c="dimmed">
              10db only reads with this key. Comments, screenshots and status moves go through the
              sign-in above. The key stays in your Mac’s Keychain.
            </Text>
            <Group align="flex-end" wrap="nowrap">
              <PasswordInput
                label={saved.current === null ? 'Linear API Key' : 'New Linear API Key'}
                placeholder="lin_api_…"
                disabled={saving || checking}
                value={apiKey}
                onChange={(event) => {
                  setApiKey(event.currentTarget.value);
                }}
                autoComplete="off"
                flex={1}
              />
              <Button
                size="sm"
                loading={saving}
                disabled={apiKey.trim() === '' || checking}
                onClick={() => void runSave({ action: 'connect', apiKey: apiKey.trim() })}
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
                    if (selected !== null)
                      void runSave({ action: 'select', connectionId: selected });
                  }}
                >
                  Use Connection
                </Button>
              </Group>
            )}
          </Stack>
        ) : null}
        {error === null ? null : (
          <Alert color="red" title="Linear read failed">
            {error}
          </Alert>
        )}

        {currentCheck === null ? null : (
          <Stack gap="md">
            <Stack gap="xs">
              {currentCheck.teams.length === 0 ? (
                <Text size="sm">This key can’t see any teams.</Text>
              ) : null}
              {currentCheck.teams.map((team) => (
                <Stack key={team.id} gap={2}>
                  <Text size="sm" fw={600}>
                    {team.name} workflow
                  </Text>
                  {stateGroups(team.states).map((group) => (
                    <Group key={group.type} gap="sm" wrap="nowrap">
                      <Text size="xs" c="dimmed" w={96} tt="capitalize">
                        {group.type}
                      </Text>
                      <Text size="sm">{group.states.map((state) => state.name).join(' → ')}</Text>
                    </Group>
                  ))}
                </Stack>
              ))}
            </Stack>
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                Linked issues
              </Text>
              {currentCheck.links.length === 0 ? (
                <Text size="sm" c="dimmed">
                  This project has no linked issues.
                </Text>
              ) : (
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
                            <Table.Td>{link.issue?.identifier ?? 'Unavailable'}</Table.Td>
                            <Table.Td>{link.issue?.state.name ?? '—'}</Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Table.ScrollContainer>
                </RaisedPanel>
              )}
              {missing === 0 ? null : (
                <Text size="xs" c="dimmed">
                  {missing} of {currentCheck.links.length} unavailable. This key may lack access to
                  those issues.
                </Text>
              )}
            </Stack>
          </Stack>
        )}
      </Stack>
    </Stack>
  );
}
