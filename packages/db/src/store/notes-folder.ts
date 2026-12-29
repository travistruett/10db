import type { ProjectId } from '@10db/contracts';
import { deleteAppSetting, getAppSetting, listAppSettings, setAppSetting } from './settings';
import type { DbReader, WriteContext } from './store';

const PREFIX = 'project.notesFolder.';
const key = (projectId: ProjectId): string => `${PREFIX}${projectId}`;

/** The folder the project names for its notes, as the builder typed it; null while it names none. */
export function getNotesFolder(db: DbReader, projectId: ProjectId): string | null {
  const value = getAppSetting(db, key(projectId));
  return typeof value === 'string' ? value : null;
}

export function setNotesFolder(ctx: WriteContext, projectId: ProjectId, path: string | null): void {
  if (path === null) deleteAppSetting(ctx, key(projectId));
  else setAppSetting(ctx, key(projectId), path);
}

/** Every project's notes folder, an archived project's included, since a restore finds it again. */
export function listNotesFolders(db: DbReader): string[] {
  return listAppSettings(db, PREFIX).flatMap(({ value }) =>
    typeof value === 'string' ? [value] : [],
  );
}
