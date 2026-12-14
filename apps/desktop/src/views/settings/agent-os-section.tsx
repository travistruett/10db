import { AgentOsState, type AgentOsStatus } from '@10db/contracts';
import { Alert, TextInput } from '@mantine/core';
import { useState } from 'react';
import { useAgentOs, useSetAgentOsFolder } from '../../daemon/queries';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { SettingRow, SettingsCard } from './setting-row';

const FOLDER_LABEL = 'Agent OS Folder';

function found(status: AgentOsStatus): { tone: ConnectionTone; label: string } {
  switch (status.state) {
    case AgentOsState.Found:
      return {
        tone: ConnectionTone.Works,
        label: `Found ${String(status.principles)} ${status.principles === 1 ? 'principle' : 'principles'}`,
      };
    case AgentOsState.NotFound:
      return { tone: ConnectionTone.Off, label: "agent-os wasn't found" };
    case AgentOsState.Unreadable:
      return {
        tone: ConnectionTone.NeedsYou,
        label: "10db can't read principles in principles.md",
      };
  }
}

/** A typed path, saved on Enter or on leaving the field; an empty one returns to the default. */
function FolderInput({
  folder,
  disabled,
  onSave,
}: {
  readonly folder: string;
  readonly disabled: boolean;
  readonly onSave: (next: string | null) => void;
}) {
  // The caller keys this on the saved folder, so a save from elsewhere replaces what is typed.
  const [draft, setDraft] = useState(folder);
  const commit = () => {
    const next = draft.trim();
    if (next !== folder) onSave(next === '' ? null : next);
  };
  return (
    <TextInput
      aria-label={FOLDER_LABEL}
      value={draft}
      disabled={disabled}
      onChange={(event) => {
        setDraft(event.currentTarget.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}

/**
 * Settings › Agent Skill, under the skill: the agent-os folder 10db compares its All Projects principles
 * with (`GET`/`PUT /settings/agent-os`). What differs is listed in the Inbox.
 */
export function AgentOsSection() {
  const status = useAgentOs();
  const setFolder = useSetAgentOsFolder();
  const data = status.data;
  const shown = data === undefined ? null : found(data);
  return (
    <SettingsCard>
      <SettingRow
        label={FOLDER_LABEL}
        description="The Inbox lists principles whose words differ from Knowledge. 10db never writes here."
        below={
          <>
            {shown === null ? null : <ConnectionStatus tone={shown.tone} label={shown.label} />}
            {setFolder.isError ? (
              <Alert color="red" variant="light" mt="xs">
                {setFolder.error.message}
              </Alert>
            ) : null}
          </>
        }
      >
        <FolderInput
          key={data?.folder ?? ''}
          folder={data?.folder ?? ''}
          disabled={data === undefined || setFolder.isPending}
          onSave={(folder) => {
            setFolder.mutate(folder);
          }}
        />
      </SettingRow>
    </SettingsCard>
  );
}
