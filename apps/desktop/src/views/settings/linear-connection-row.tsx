import type { LinearReadsDto, LinearSignInRowDto, ProjectDto } from '@10db/contracts';
import {
  ActionIcon,
  Anchor,
  Button,
  Group,
  Menu,
  Stack,
  Switch,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconDots, IconKey } from '@tabler/icons-react';
import { Fragment, useState } from 'react';
import { useLinearReadActions } from '../../daemon/linear-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ConnectionStatus } from './connection-status';
import { LinearKeyForm } from './linear-key-form';
import { linearConnection } from './linear-connection';
import { LinkedIssuesModal } from './linked-issues-modal';
import { SettingRow } from './setting-row';

const Panel = { Key: 'key', Check: 'check', Disconnect: 'disconnect' } as const;
type Panel = (typeof Panel)[keyof typeof Panel];

/** What a working key can do. Where there is one thing to do, the row has a button for it, never a menu of one. */
function KeyMenu({ onPick }: { readonly onPick: (panel: Panel) => void }) {
  return (
    <Menu position="bottom-start">
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" aria-label="Linear options">
          <IconDots size={16} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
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
 * be done to it and the switch. Connect takes a key, the one way 10db itself connects to Linear; an agent account
 * that already reaches Linear is used without one, and is set up on Settings › MCP Servers.
 */
export function LinearConnectionRow({
  project,
  reads,
  signIn,
  connect,
  on,
  notes,
  onToggle,
  onKeyed,
}: {
  readonly project: ProjectDto;
  readonly reads: LinearReadsDto;
  readonly signIn: LinearSignInRowDto | undefined;
  /** Neither a key nor the account reaches Linear yet. */
  readonly connect: boolean;
  readonly on: boolean;
  /** What the daemon says about the saved switch, such as Trust holding Linear back. */
  readonly notes: readonly string[];
  readonly onToggle: (on: boolean) => void;
  /** Connect ended with a saved key: Linear is meant to be on. */
  readonly onKeyed: () => Promise<unknown>;
}) {
  const actions = useLinearReadActions(project.id);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyed = reads.current !== null || reads.unavailable;
  const others = reads.connections.filter((c) => c.id !== reads.current?.id);
  const connection = linearConnection(reads, signIn);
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
      // The key is saved from here on: a failure to turn Linear on shows on the row, not as a key to enter again.
      setPanel(null);
      if (connect) await onKeyed();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The key could not be saved.');
    } finally {
      setSaving(false);
    }
  };
  const editing = panel === Panel.Key || (reads.unavailable && on);
  const saved =
    others.length === 0 ? null : (
      <Text size="xs" c="dimmed">
        Or use a saved key:{' '}
        {others.map((other, i) => (
          <Fragment key={other.id}>
            {i > 0 ? ', ' : null}
            <Anchor
              component="button"
              type="button"
              inherit
              underline="always"
              aria-label={`Use the Saved ${other.workspaceName} Key`}
              disabled={saving}
              onClick={() => void save({ action: 'select', connectionId: other.id })}
            >
              {other.workspaceName}
            </Anchor>
          </Fragment>
        ))}
      </Text>
    );
  // Under the words, not beside the switch: a workspace's name can be long, and a switch's column never gives way.
  const connectionLine =
    connect || (!on && reads.current === null) ? null : (
      <Group gap="xs" wrap="nowrap" mih={28}>
        {connection === null ? null : (
          <ConnectionStatus tone={connection.tone} label={connection.label} />
        )}
        {reads.current !== null ? (
          <KeyMenu onPick={open} />
        ) : editing ? null : (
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
      </Group>
    );
  return (
    <>
      <SettingRow
        label="Use Linear"
        description="Read and update each task's linked issue."
        help="Builds read the issue. 10db comments on it with screenshots and moves its status. It uses this project's Linear key when it has one, and its agent account's MCP sign-in when it doesn't. The key stays in your Mac's Keychain."
        {...(connectionLine === null && notes.length === 0 && !editing && error === null
          ? {}
          : {
              below: (
                <Stack gap="xs">
                  {connectionLine}
                  {notes.map((note) => (
                    <Text key={note} size="xs" c="dimmed">
                      {note}
                    </Text>
                  ))}
                  {panel === null && !editing && error !== null ? (
                    <Text size="xs" c="red">
                      {error}
                    </Text>
                  ) : null}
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
                      onDisconnect={() => {
                        open(Panel.Disconnect);
                      }}
                      saved={saved}
                      comparing={!keyed}
                    />
                  ) : null}
                </Stack>
              ),
            })}
      >
        <Group justify="flex-end" gap="xs" wrap="nowrap">
          {connect ? (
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
            <Switch
              aria-label="Use Linear"
              checked={on}
              onChange={(event) => {
                onToggle(event.currentTarget.checked);
              }}
            />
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
        the agent account&apos;s MCP sign-in.
      </ConfirmModal>
    </>
  );
}
