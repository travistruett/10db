import { AppCommandIntent, EventType, type AppPreviewHealthDto, ProjectId } from '@10db/contracts';
import { getProject, type TendbDatabase } from '@10db/db';
import type { EventBus, StateStore } from '../events';
import type { Logger } from '../log';
import { lastCommandRuns, signInRecordOf } from '../pictures';
import { appPreviewHealth } from './health-rule';

// Each project's health is read from the kept runs when asked, and compared with what was last said:
// a change logs once and tells the windows, a repeat of the same reading says nothing.

export interface AppPreviewHealthMonitor {
  /** The project's health now. */
  read(projectId: ProjectId): AppPreviewHealthDto;
  /** Reads it again after something that bears on it; a change logs once and emits an event. */
  check(projectId: ProjectId): void;
  /** Stops listening for project changes. */
  stop(): void;
}

/** The project's health, from its saved commands, last runs, failed sign-in and 10db.json. */
export function readAppPreviewHealth(db: TendbDatabase, projectId: ProjectId): AppPreviewHealthDto {
  const project = getProject(db, projectId);
  const failure = signInRecordOf(db, projectId);
  return appPreviewHealth({
    appUrl: project.appUrl,
    commands: {
      [AppCommandIntent.Setup]: project.repoFile?.actions.setup?.command ?? null,
      [AppCommandIntent.Start]: project.appStartCommand,
      [AppCommandIntent.SignIn]: project.devLoginCommand,
      [AppCommandIntent.Teardown]: project.copyTeardownCommand,
    },
    runs: lastCommandRuns(db, project),
    projectFileProblem: project.repoFile?.problem ?? null,
    signInFailure:
      failure === null
        ? null
        : {
            problem: failure.problem,
            command: failure.command,
            tail: failure.tail,
            at: failure.at,
          },
  });
}

export function createAppPreviewHealthMonitor(deps: {
  readonly state: StateStore;
  readonly bus: EventBus;
  readonly logger: Logger;
}): AppPreviewHealthMonitor {
  const said = new Map<ProjectId, string>();
  const read = (projectId: ProjectId): AppPreviewHealthDto =>
    readAppPreviewHealth(deps.state.db, projectId);

  function check(projectId: ProjectId): void {
    try {
      const health = read(projectId);
      const key = `${health.state}\n${health.step ?? ''}\n${health.sentence}`;
      const before = said.get(projectId);
      if (before === key) return;
      said.set(projectId, key);
      const line = { projectId, state: health.state, step: health.step };
      if (health.state === 'failing') deps.logger.warn(line, health.sentence);
      else deps.logger.info(line, health.sentence);
      // The first reading after the daemon starts has nothing to change from: no window is behind on it.
      if (before === undefined) return;
      deps.state.write((ctx) => {
        ctx.emit({
          type: EventType.AppPreviewHealthChanged,
          entityType: 'app_preview_health',
          entityId: projectId,
          data: { state: health.state },
        });
      });
    } catch (error) {
      // A project deleted under the check, or a read that failed: the line is read again when asked.
      deps.logger.warn(
        { projectId, err: error instanceof Error ? error.message : String(error) },
        "a project's App Preview health not checked",
      );
    }
  }

  const unsubscribe = deps.bus.subscribe((event) => {
    if (event.type !== EventType.ProjectChanged) return;
    const parsed = ProjectId.safeParse(event.entityId);
    if (parsed.success) check(parsed.data);
  });

  return { read, check, stop: unsubscribe };
}
