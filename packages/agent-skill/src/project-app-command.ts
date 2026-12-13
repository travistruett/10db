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
import { AppUnreachableError, TendbError } from './errors';
import { projectsNamed } from './project-ref';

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

/** Fixed words for each way the read can fail: a server's body or message is never shown. */
function refusalOf(e: TendbError): TendbError {
  if (e instanceof AppUnreachableError) return e;
  switch (e.status) {
    case 401:
      return new TendbError('10db refused the token (401). Restart the app or rerun.', 401);
    case 409:
      return new TendbError(
        "This 10db-task skill isn't the one this 10db app ships. Restart 10db to update it.",
        409,
      );
    case null:
      return new TendbError(UNREADABLE);
    default:
      return new TendbError('The 10db app could not answer the project read.', e.status);
  }
}

async function readProject(ref: string, deps: CommandDeps): Promise<AppProject> {
  let raw: unknown;
  try {
    raw = await deps.api('GET', '/projects');
  } catch (e) {
    if (e instanceof TendbError) throw refusalOf(e);
    throw e;
  }
  const rows = Rows.safeParse(raw);
  if (!rows.success || new Set(rows.data.map((p) => p.id)).size !== rows.data.length) {
    throw new TendbError(UNREADABLE);
  }
  const [only, ...others] = projectsNamed(rows.data, ref);
  if (!only) throw new TendbError('No project has that ID or name. Run context to list them.');
  if (others.length > 0) {
    throw new TendbError('More than one project has that name. Give the ID, as context lists it.');
  }
  const project = AppProject.safeParse(only);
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
