import {
  AppCommandSettings,
  AppUrl,
  copySignInCommand,
  CopyProfile,
  copyStartCommand,
  folderCommand,
  isCopyOnlyCommand,
  profileSignInCommand,
  ProjectId,
  unfoldCommand,
} from '@10db/contracts';
import { z } from 'zod';
import { isOption } from './command-arguments';
import type { CommandDeps } from './commands';
import { usageOf } from './command-specs';
import { TendbError } from './errors';
import { requireNamedProject } from './project-ref';
import { readList } from './tasks-command';

const UNREADABLE = 'The 10db app answered this project in a form this skill does not read.';

/** Enough of every project to choose one; the rest of a row is read only for the one chosen. */
const Rows = z.array(z.looseObject({ id: ProjectId, name: z.string() }));

/** All the view reads of the chosen project. Nothing has a default: a missing setting is not an off one. */
const AppProject = AppCommandSettings.extend({
  id: ProjectId,
  name: z.string(),
  appUrl: AppUrl.nullable(),
  repoFile: z.object({ copy: CopyProfile.nullable() }).optional(),
});
type AppProject = z.output<typeof AppProject>;

/** Where the command a copy runs comes from. */
type Source = 'profile' | 'copy_only' | 'own_branch' | 'folder_fallback';

/** Fixed: they say what the answer does and does not show, whatever the project holds. */
const NOTES = [
  'Configuration only: nothing was run, and this says nothing about readiness, authorization, browser state, success, memory or captures.',
  'For page mapping run pages <projectId> --preview; for recorded evidence run pictures <taskId>.',
  "copy is a task's own copy, not a Workbench pass's: a pass app may be served by the preview command and still sign in.",
  "With no copy start command, 10db starts no app in a task copy: pictures use the folder's app address and sign-in.",
  "folder_fallback means the folder's command has no copy branch 10db wrote; the command is not looked inside.",
];

const REFUSALS = {
  unreadable: UNREADABLE,
  failed: 'The 10db app could not answer the project read.',
};

async function readProject(ref: string, deps: CommandDeps): Promise<AppProject> {
  const rows = await readList(deps, '/projects', Rows, REFUSALS);
  const project = AppProject.safeParse(requireNamedProject(rows, ref));
  if (!project.success) throw new TendbError(UNREADABLE);
  return project.data;
}

/** A command as the builder's own folder has it. */
function folderSetting(command: string | null) {
  const configured = folderCommand(command) !== null;
  return { configured, blockedBy: command !== null && !configured ? 'copy_only' : null };
}

/** Where a copy's command comes from, for one the project itself holds. */
function sourceOf(command: string): Source {
  const folded = unfoldCommand(command);
  if (folded !== null) return folded.folder === null ? 'copy_only' : 'own_branch';
  return isCopyOnlyCommand(command) ? 'copy_only' : 'folder_fallback';
}

function viewOf(project: AppProject) {
  const profile = project.repoFile?.copy ?? null;
  const { appStartCommand, devLoginCommand, copiesRunApp, copyTeardownCommand } = project;
  const start = copyStartCommand(project);
  const signIn = copySignInCommand(project);
  const profileSignsIn = profile !== null && profileSignInCommand(profile) !== null;
  return {
    format: 1,
    project: { id: project.id, name: project.name },
    copyProfile: profile !== null,
    folder: {
      appUrl: project.appUrl,
      start: folderSetting(appStartCommand),
      signIn: folderSetting(devLoginCommand),
    },
    copy: {
      // The "copies run their own app" switch; a copy profile turns it on by itself.
      appSwitch: copiesRunApp,
      start: {
        configured: start !== null,
        source: start === null ? null : profile !== null ? 'profile' : sourceOf(start),
        blockedBy:
          profile === null && !copiesRunApp && appStartCommand !== null ? 'copy_app_off' : null,
      },
      signIn: {
        configured: signIn !== null,
        source: signIn === null ? null : profileSignsIn ? 'profile' : sourceOf(signIn),
        blockedBy: signIn !== null && start === null ? 'no_copy_app_command' : null,
      },
      teardown: {
        configured: copyTeardownCommand !== null,
        source:
          copyTeardownCommand === null ? null : profile !== null ? 'profile' : 'project_command',
      },
    },
    notes: NOTES,
  };
}

/**
 * `project <projectId|name> --app`: which app and sign-in the builder's folder and a task copy are set up to use,
 * as one line of JSON. One read of the projects; it runs nothing and never prints a command, path or other
 * project.
 */
export async function printProjectApp(args: readonly string[], deps: CommandDeps): Promise<void> {
  const rest = args.filter((arg) => arg !== '--app');
  const [ref] = rest;
  if (args.length !== 2 || rest.length !== 1 || !ref || isOption(ref)) {
    throw new TendbError(`usage: ${usageOf('project')}`);
  }
  deps.out(JSON.stringify(viewOf(await readProject(ref, deps))));
}
