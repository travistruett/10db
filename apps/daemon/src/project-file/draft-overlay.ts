import {
  overlayProjectFile,
  ProjectFileFrom,
  type CopyProfile,
  type ProjectDto,
  type ProjectFileActions,
} from '@10db/contracts';

/**
 * The project with a draft `10db.json`'s actions laid over it, as if the file stood at the base: its setup,
 * app, sign-in and teardown run in place of the project's. The copy profile is the saved file's unless given. Settings stay what `repoFile.settings` holds.
 */
export function withDraftFile(
  saved: ProjectDto,
  actions: ProjectFileActions,
  copy: CopyProfile | null = saved.repoFile?.copy ?? null,
): ProjectDto {
  const settings = saved.repoFile?.settings ?? {
    appStartCommand: saved.appStartCommand,
    devLoginCommand: saved.devLoginCommand,
    copyTeardownCommand: saved.copyTeardownCommand,
    copiesRunApp: saved.copiesRunApp,
  };
  const snapshot = { actions, copy, problem: null, from: ProjectFileFrom.Base, proposal: null };
  return {
    ...saved,
    ...overlayProjectFile(settings, snapshot),
    repoFile: { ...snapshot, settings },
  };
}
