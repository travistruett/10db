import {
  overlayProjectFile,
  type AppCommandSettings,
  ProjectFileFrom,
  type CopyProfile,
  type ProjectDto,
  type ProjectFileActions,
} from '@10db/contracts';

/** What the project's own Settings hold, under any file laid over them. */
export function settingsOf(project: ProjectDto): AppCommandSettings {
  return (
    project.repoFile?.settings ?? {
      appStartCommand: project.appStartCommand,
      devLoginCommand: project.devLoginCommand,
      copyTeardownCommand: project.copyTeardownCommand,
      copiesRunApp: project.copiesRunApp,
    }
  );
}

/**
 * The project with a draft `10db.json`'s actions laid over it, as if the file stood at the base: its setup,
 * app, sign-in and teardown run in place of the project's. The copy profile is the saved file's unless given. Settings stay what `repoFile.settings` holds.
 */
export function withDraftFile(
  saved: ProjectDto,
  actions: ProjectFileActions,
  copy: CopyProfile | null = saved.repoFile?.copy ?? null,
): ProjectDto {
  const settings = settingsOf(saved);
  const snapshot = {
    actions,
    copy,
    problem: null,
    from: ProjectFileFrom.Base,
    proposal: null,
    provedAt: null,
  };
  return {
    ...saved,
    ...overlayProjectFile(settings, snapshot),
    repoFile: { ...snapshot, settings },
  };
}
