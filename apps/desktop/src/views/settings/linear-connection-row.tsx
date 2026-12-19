import {
  LinearVia,
  type LinearReadsDto,
  type LinearSignInRowDto,
  type ProjectDto,
} from '@10db/contracts';
import { ActionIcon, Group, Menu, Stack, Switch, Text } from '@mantine/core';
import { IconDots } from '@tabler/icons-react';
import { useState } from 'react';
import { useLinearReadActions } from '../../daemon/linear-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { LinearKeyForm } from './linear-key-form';
import { LinkedIssuesModal } from './linked-issues-modal';
import { SettingRow } from './setting-row';
import { ConnectLinearButton } from './sign-ins/project-rows';

/** How the project reaches Linear, in words: its key when it has one, else its account's sign-in. */
function connection(
  reads: LinearReadsDto,
  row: LinearSignInRowDto | undefined,
): { readonly tone: ConnectionTone; readonly label: string } | null {
  if (reads.current !== null)
    return { tone: ConnectionTone.Works, label: reads.current.workspaceName };
  if (reads.unavailable) return { tone: ConnectionTone.NeedsYou, label: 'Key needs replacing' };
  if (row === undefined) return null;
  if (row.via === LinearVia.Connector)
    return { tone: ConnectionTone.Works, label: 'Through claude.ai' };
  if (row.via === LinearVia.Server && row.signedIn === true)
    return { tone: ConnectionTone.Works, label: 'Connected' };
  return { tone: ConnectionTone.Off, label: 'Not checked yet' };
}

const Panel = { Key: 'key', Check: 'check', Disconnect: 'disconnect' } as const;
type Panel = (typeof Panel)[keyof typeof Panel];

/**
 * The project's one Linear line: its connection, a ⋯ menu for the key, and the switch. A key is the whole
 * connection while one is saved; the account's sign-in is used without one. `connect` is the account's row
 * while neither works yet, and Connect Linear stands where the switch would.
 */
export function LinearConnectionRow({
  project,
  reads,
  signIn,
  connect,
  on,
  notes,
  onToggle,
  onConnecting,
}: {
  readonly project: ProjectDto;
  readonly reads: LinearReadsDto;
  readonly signIn: LinearSignInRowDto | undefined;
  readonly connect: LinearSignInRowDto | null;
  readonly on: boolean;
  /** What the daemon says about the saved switch, such as Trust holding Linear back. */
  readonly notes: readonly string[];
  readonly onToggle: (on: boolean) => void;
  readonly onConnecting: (connecting: boolean) => void;
}) {
  const actions = useLinearReadActions(project.id);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyed = reads.current !== null || reads.unavailable;
  const others = reads.connections.filter((c) => c.id !== reads.current?.id);
  const state = connection(reads, signIn);
  const open = (next: Panel | null) => {
    setError(null);
    setPanel(next);
  };
  const save = async (
    input:
      | { readonly action: 'connect'; readonly apiKey: string }
      | { readonly action: 'select'; readonly connectionId: string }
      | { readonly action: 'disconnect' },
  ): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await actions.save({ revision: reads.revision, ...input });
      setPanel(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The key could not be saved.');
    } finally {
      setSaving(false);
    }
  };
  const editing = panel === Panel.Key;
  const failure = panel === null ? error : null;
  return (
    <>
      <SettingRow
        label="Use Linear"
        description="Builds read a task's linked issue, then comment on it and move its status."
        help="Reading and updating go together, so an issue never falls behind its task. 10db uses this project's Linear key when it has one, and its agent account's Linear sign-in when it doesn't."
        {...(notes.length === 0 && !editing && failure === null
          ? {}
          : {
              below: (
                <Stack gap="xs">
                  {notes.map((note) => (
                    <Text key={note} size="xs" c="dimmed">
                      {note}
                    </Text>
                  ))}
                  {failure === null ? null : (
                    <Text size="xs" c="red">
                      {failure}
                    </Text>
                  )}
                  {editing ? (
                    <LinearKeyForm
                      replacing={keyed}
                      saving={saving}
                      error={error}
                      onSave={(apiKey) => void save({ action: 'connect', apiKey })}
                      onCancel={() => {
                        open(null);
                      }}
                    />
                  ) : null}
                </Stack>
              ),
            })}
      >
        <Group justify="flex-end" gap="xs" wrap="nowrap">
          {connect === null ? (
            state === null || !on ? null : (
              <ConnectionStatus tone={state.tone} label={state.label} />
            )
          ) : (
            <ConnectLinearButton
              project={project}
              row={connect}
              onStarted={() => {
                onConnecting(true);
              }}
              onFinished={() => {
                onConnecting(false);
              }}
            />
          )}
          <Menu position="bottom-end">
            <Menu.Target>
              <ActionIcon variant="subtle" aria-label="Linear options">
                <IconDots size={16} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {reads.current === null ? null : (
                <Menu.Item
                  onClick={() => {
                    open(Panel.Check);
                  }}
                >
                  Check Linked Issues
                </Menu.Item>
              )}
              <Menu.Item
                onClick={() => {
                  open(Panel.Key);
                }}
              >
                {keyed ? 'Replace Key' : 'Use an API Key'}
              </Menu.Item>
              {others.map((other) => (
                <Menu.Item
                  key={other.id}
                  disabled={saving}
                  onClick={() => void save({ action: 'select', connectionId: other.id })}
                >
                  {`Use ${other.workspaceName}’s Saved Key`}
                </Menu.Item>
              ))}
              {keyed ? (
                <Menu.Item
                  color="red"
                  onClick={() => {
                    open(Panel.Disconnect);
                  }}
                >
                  Disconnect
                </Menu.Item>
              ) : null}
            </Menu.Dropdown>
          </Menu>
          {connect === null ? (
            <Switch
              aria-label="Use Linear"
              checked={on}
              onChange={(event) => {
                onToggle(event.currentTarget.checked);
              }}
            />
          ) : null}
        </Group>
      </SettingRow>
      <LinkedIssuesModal
        opened={panel === Panel.Check}
        projectId={project.id}
        revision={reads.revision}
        onClose={() => {
          open(null);
        }}
      />
      <ConfirmModal
        opened={panel === Panel.Disconnect}
        title="Disconnect This Linear Key?"
        confirmLabel="Disconnect"
        destructive
        loading={saving}
        error={error}
        onCancel={() => {
          open(null);
        }}
        onConfirm={() => void save({ action: 'disconnect' })}
      >
        10db stops using the key in this project and removes it from your Keychain unless another
        project uses it. The project goes back to its agent account&apos;s Linear sign-in.
      </ConfirmModal>
    </>
  );
}
