import type { ProjectDto } from '@10db/contracts';
import { TextInput } from '@mantine/core';
import { useNotesFolder, useSetNotesFolder } from '../../daemon/notes-folder-queries';
import { MONO_INPUT } from './project-fields-state';
import { SettingRow } from './setting-row';
import { useDraft } from './settings-drafts';

const NOTES_FOLDER_LABEL = 'Notes Folder';

/** The folder outside the repository where sessions without Full access may write the project's plans and notes. */
export function NotesFolderSetting({ project }: { readonly project: ProjectDto }) {
  const setting = useNotesFolder(project.id);
  const set = useSetNotesFolder(project.id);
  const folder = useDraft({
    saved: setting.data === undefined ? undefined : (setting.data.path ?? ''),
    save: (text) => set.mutateAsync(text.trim() === '' ? null : text.trim()),
    same: (a, b) => a.trim() === b.trim(),
  });
  return (
    <SettingRow
      label={NOTES_FOLDER_LABEL}
      description="Where the project keeps plans and notes outside the repository."
      help="Sessions can create and change files in this folder without Full access. An open session picks up a change with your next message."
    >
      <TextInput
        aria-label={NOTES_FOLDER_LABEL}
        placeholder="Optional, such as ~/Notes/my-project"
        styles={MONO_INPUT}
        value={folder.value ?? ''}
        disabled={setting.data === undefined}
        onChange={(event) => {
          folder.set(event.currentTarget.value);
        }}
      />
    </SettingRow>
  );
}
