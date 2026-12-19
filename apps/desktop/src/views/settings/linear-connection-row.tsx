import {
  LinearVia,
  type LinearReadsDto,
  type LinearSignInRowDto,
  type ProjectDto,
} from '@10db/contracts';
import { ActionIcon, Button, Group, Menu, Stack, Switch, Text, Tooltip } from '@mantine/core';
import { IconDots, IconKey } from '@tabler/icons-react';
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

/** What a saved key can do. A project with none has one action, so it gets a button, never a menu of one. */
function KeyMenu({
  working,
  onPick,
}: {
  readonly working: boolean;
  readonly onPick: (panel: Panel) => void;
}) {
  return (
    <Menu position="bottom-end">
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" aria-label="Linear options">
          <IconDots size={16} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {working ? (
          <>
            <Menu.Item
              onClick={() => {
                onPick(Panel.Check);
              }}
            >
              Check Linked Issues
            </Menu.Item>
            <Menu.Item
              onClick={() => {
                onPick(Panel.Key);
              }}
            >
              Replace Key
            </Menu.Item>
          </>
        ) : null}
        <Menu.Item
          color="red"
          onClick={() => {
            onPick(Panel.Disconnect);
          }}
        >
          Disconnect
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

/**
 * The project's one Linear line. Not connected, it is a Connect button. Connected, it is the connection, what can
 * be done to it and the switch. A key is the whole connection while one is saved; the account's sign-in is used
 * without one. `connect` is the account's row while neither works yet.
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
  onKeyed,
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
  /** Connect ended with a saved key: Linear is meant to be on. */
  readonly onKeyed: () => Promise<unknown>;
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
      if (connect !== null) await onKeyed();
      setPanel(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The key could not be saved.');
    } finally {
      setSaving(false);
    }
  };
  const editing = panel === Panel.Key || (reads.unavailable && on);
  const instead =
    connect === null && others.length === 0 ? null : (
      <Group gap="xs">
        {others.map((other) => (
          <Button
            key={other.id}
            size="compact-sm"
            variant="default"
            disabled={saving}
            onClick={() => void save({ action: 'select', connectionId: other.id })}
          >
            {`Use the Saved ${other.workspaceName} Key`}
          </Button>
        ))}
        {connect === null ? null : (
          <ConnectLinearButton
            project={project}
            row={connect}
            action="Sign In Instead"
            onStarted={() => {
              onConnecting(true);
            }}
            onFinished={() => {
              onConnecting(false);
              open(null);
            }}
          />
        )}
      </Group>
    );
  return (
    <>
      <SettingRow
        label="Use Linear"
        description="Read and update each task's linked issue."
        help="Builds read the issue. 10db comments on it with screenshots and moves its status. It uses this project's Linear key when it has one, and its agent account's Linear sign-in when it doesn't. The key stays in your Mac's Keychain."
        {...(notes.length === 0 && !editing
          ? {}
          : {
              below: (
                <Stack gap="xs">
                  {notes.map((note) => (
                    <Text key={note} size="xs" c="dimmed">
                      {note}
                    </Text>
                  ))}
                  {editing ? (
                    <LinearKeyForm
                      action={keyed ? 'Replace Key' : 'Connect'}
                      saving={saving}
                      error={panel === Panel.Disconnect ? null : error}
                      onSave={(apiKey) => void save({ action: 'connect', apiKey })}
                      onCancel={
                        panel === Panel.Key
                          ? () => {
                              open(null);
                            }
                          : null
                      }
                      instead={instead}
                    />
                  ) : null}
                </Stack>
              ),
            })}
      >
        <Group justify="flex-end" gap="xs" wrap="nowrap">
          {connect !== null ? (
            editing ? null : (
              <Button
                size="compact-sm"
                aria-label="Connect Linear"
                onClick={() => {
                  open(Panel.Key);
                }}
              >
                Connect
              </Button>
            )
          ) : (
            <>
              {state === null || !on ? null : (
                <ConnectionStatus tone={state.tone} label={state.label} />
              )}
              {keyed ? (
                <KeyMenu working={reads.current !== null} onPick={open} />
              ) : !on || editing ? null : (
                <Tooltip label="Use an API Key" withArrow>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    aria-label="Use an API Key"
                    onClick={() => {
                      open(Panel.Key);
                    }}
                  >
                    <IconKey size={16} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
              )}
              <Switch
                aria-label="Use Linear"
                checked={on}
                onChange={(event) => {
                  onToggle(event.currentTarget.checked);
                }}
              />
            </>
          )}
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
        10db removes the key from your Keychain, unless another project uses it, and goes back to
        the agent account&apos;s Linear sign-in.
      </ConfirmModal>
    </>
  );
}
