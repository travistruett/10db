import { z } from 'zod';
import { VerifyStep } from './app-verdict';
import { AppBudgetAsk } from './app-resources';
import {
  COMPOSE_PROJECT_VARIABLE,
  profileSignInCommand,
  profileStartCommand,
  type CopyProfile,
} from './copy-profile';
import { COPY_ID_VARIABLE, COPY_NAME_VARIABLE, PLACE_VARIABLE } from './local-copy';
import { inOwnShell } from './own-shell';

// A project has one command to start its app, one to sign in and one to tear a copy down. Each is told
// which copy it runs for (`TENDB_COPY_ID`, unset in the builder's own folder), where the app answers
// (`TENDB_APP_URL`) and the port (`PORT`), and adapts by itself.

export { PROJECT_COMMAND_MAX_CHARS } from './project-command-length';

/**
 * What each of a project's commands is for: its three app commands, and the setup action only the
 * repository's 10db.json can name.
 */
export const AppCommandIntent = {
  Setup: 'setup',
  Start: 'start',
  SignIn: 'signIn',
  Teardown: 'teardown',
} as const;
export type AppCommandIntent = (typeof AppCommandIntent)[keyof typeof AppCommandIntent];

/** Whether a command ran for a separate copy or in the builder's own folder. */
export const CommandRunPlace = { Copy: 'copy', Folder: 'folder' } as const;
export type CommandRunPlace = (typeof CommandRunPlace)[keyof typeof CommandRunPlace];

/** A command's last real run. A sign-in passed only once the browser was signed in with what it printed. */
export const CommandRunDto = z
  .object({
    ok: z.boolean(),
    at: z.string(),
    where: z.enum(CommandRunPlace),
    /** What went wrong, in a plain sentence; null for a run that passed. */
    problem: z.string().nullable(),
    /** The last lines a failed run printed, masked; empty when it printed none. */
    output: z.string(),
    /** The step of a check the run failed at, when a verifier ran it; null otherwise. */
    step: z.enum(VerifyStep).nullable().default(null),
    /** The commit of the folder it ran in, when a verifier ran it; null otherwise. */
    sha: z.string().nullable().default(null),
  })
  .strict();
export type CommandRunDto = z.infer<typeof CommandRunDto>;

/** What a test of the commands in a throwaway copy is doing, in the order it does it. */
export const CommandTestStep = {
  Copy: 'copy',
  Start: 'start',
  SignIn: 'signIn',
  Teardown: 'teardown',
  Wait: 'wait',
} as const;
export type CommandTestStep = (typeof CommandTestStep)[keyof typeof CommandTestStep];

/** Whether a project's app, its sign-in and its copies work, as one word. */
export const AppPreviewHealthState = {
  Working: 'working',
  Failing: 'failing',
  Unchecked: 'unchecked',
  Off: 'off',
} as const;
export type AppPreviewHealthState =
  (typeof AppPreviewHealthState)[keyof typeof AppPreviewHealthState];

/** How a failing sign-in's health sentence opens; the problem follows, then a full stop. */
export const SIGN_IN_FAILS_PREFIX = 'Sign-in fails: ';

/** The step a failing health names: the repository's file, or one of the commands. */
export const AppPreviewStep = { ProjectFile: 'projectFile', ...AppCommandIntent } as const;
export type AppPreviewStep = (typeof AppPreviewStep)[keyof typeof AppPreviewStep];

/**
 * One project's App Preview health line: whether its app starts, signs in and tears copies down, said
 * in one sentence the builder can act on. Shown in Workbench's start page, Settings, the picture posts
 * and the daemon log. Never holds an address, token or secret: the tail is masked.
 */
export const AppPreviewHealthDto = z
  .object({
    state: z.enum(AppPreviewHealthState),
    /** The first failing step in pipeline order; null unless the state is failing. */
    step: z.enum(AppPreviewStep).nullable(),
    sentence: z.string(),
    /** The last masked lines the failing step printed; empty when none or not failing. */
    tail: z.string(),
    /** When the evidence behind the line was taken; null when there is none. */
    at: z.string().nullable(),
  })
  .strict();
export type AppPreviewHealthDto = z.infer<typeof AppPreviewHealthDto>;

/** A project's app commands as Settings shows them (`GET /projects/:id/commands`). */
export const ProjectCommandsDto = z
  .object({
    /** Each intent's last run of the command as it is saved now; null when it has not run. */
    runs: z
      .object({
        /** The 10db.json setup action's; null too when the file names none. */
        setup: CommandRunDto.nullable(),
        start: CommandRunDto.nullable(),
        signIn: CommandRunDto.nullable(),
        teardown: CommandRunDto.nullable(),
      })
      .strict(),
    /** The step the test under way is at; null when none runs. */
    testing: z.enum(CommandTestStep).nullable(),
    /** Why the last test could not run at all, such as no copy being cut; null otherwise. */
    testProblem: z.string().nullable(),
    /** What the builder is asked when the test's copy app does not fit in memory; null otherwise. */
    testAsk: AppBudgetAsk.nullable(),
    /** When the picture of the signed-in page was taken (`GET …/commands/shot`); null when there is none. */
    shotAt: z.string().nullable(),
    health: AppPreviewHealthDto,
  })
  .strict();
export type ProjectCommandsDto = z.infer<typeof ProjectCommandsDto>;

/**
 * The start command a copy runs for its own app, or null when copies run none: their pictures are then
 * taken at the project's app, once the work is there. A copy profile's stack is started by the command
 * 10db builds from it; only copies read the profile.
 */
export function copyStartCommand(project: {
  readonly copiesRunApp: boolean;
  readonly appStartCommand: string | null;
  readonly repoFile?: { readonly copy: CopyProfile | null } | undefined;
}): string | null {
  const profile = project.repoFile?.copy ?? null;
  if (profile !== null) return profileStartCommand(profile);
  return project.copiesRunApp ? project.appStartCommand : null;
}

/** The sign-in command a copy runs: the profile's, inside its service, else the project's own. */
export function copySignInCommand(project: {
  readonly devLoginCommand: string | null;
  readonly repoFile?: { readonly copy: CopyProfile | null } | undefined;
}): string | null {
  const profile = project.repoFile?.copy ?? null;
  return (profile === null ? null : profileSignInCommand(profile)) ?? project.devLoginCommand;
}

/** Whether a copy has a way to sign in: the profile's, or the project's own dev login. */
export function hasCopySignIn(project: {
  readonly devLoginCommand: string | null;
  readonly repoFile?: { readonly copy: CopyProfile | null } | undefined;
}): boolean {
  return copySignInCommand(project) !== null;
}

/** The first line of a command that does something only in a copy: nothing runs it in the folder. */
export const COPY_ONLY_HEADER = '# 10db: only a copy runs this';

/** What names a copy, set in one and unset in the folder. */
const NAMES_A_COPY = `(?:${COPY_ID_VARIABLE}|${COPY_NAME_VARIABLE}|${COMPOSE_PROJECT_VARIABLE})`;
/** Such a name read with nothing to use in its place: empty, or an error, in the folder. */
const NEEDS_A_COPY = new RegExp(`\\$(?:${NAMES_A_COPY}\\b|\\{${NAMES_A_COPY}(?::?\\?[^}]*)?\\})`);
/** What a shell skips, which reads no name. */
const SHELL_COMMENT = /(^|\s)#.*$/gm;
/** A way for a command to tell the folder from a copy, or to do without a copy's name there. */
const ADAPTS = new RegExp(
  `\\b${PLACE_VARIABLE}\\b|\\$\\{${NAMES_A_COPY}:?[-+=]|(?:^|[\\s;&|(])(?:if|case|test|\\[\\[?)\\s`,
);

/**
 * Whether only a copy can run a command, so the folder has no command of this kind: 10db wrote it that
 * way, or it reads a copy's name in a straight line, with no branch and nothing to use in the name's place.
 * One whose script copes with an empty name says so with `${…:-}`, or by naming `PLACE_VARIABLE`.
 */
export function isCopyOnlyCommand(command: string): boolean {
  return (
    command.startsWith(`${COPY_ONLY_HEADER}\n`) ||
    (NEEDS_A_COPY.test(command.replace(SHELL_COMMENT, '$1')) && !ADAPTS.test(command))
  );
}

/** `command` as the builder's own folder runs it: null when there is none, or it is only a copy's. */
export function folderCommand(command: string | null): string | null {
  return command === null || isCopyOnlyCommand(command) ? null : command;
}

// Reads the copy id, not `TENDB_PLACE`: stored commands carry this exact text and
// `unfoldCommand` parses it.
const IN_COPY = `if [ -n "\${${COPY_ID_VARIABLE}:-}" ]; then`;

/** `command` as one shell word run by its own shell, so nothing in it ends the branch around it. */
const inBranch = (command: string): string => `  ${inOwnShell(command)}`;

/**
 * One command that runs `copy` in a copy and `folder` anywhere else. With no copy variant, or one that
 * is the folder's own, the folder's command is returned as it is. The migration that folded the stored
 * pairs writes the same text.
 */
export function foldCommands(folder: string | null, copy: string | null): string | null {
  if (copy === null || copy === folder) return folder;
  if (folder === null) return [COPY_ONLY_HEADER, IN_COPY, inBranch(copy), 'fi'].join('\n');
  return [IN_COPY, inBranch(copy), 'else', inBranch(folder), 'fi'].join('\n');
}

/** One branch's line as `inBranch` writes it, and the newline after it. */
const BRANCH = /^ {2}sh -c '((?:[^']|'\\'')*)'\n/;

/** What a command `foldCommands` wrote runs in each place; null for a command it did not write. */
export function unfoldCommand(
  command: string,
): { readonly folder: string | null; readonly copy: string } | null {
  const header = `${COPY_ONLY_HEADER}\n`;
  let rest = command.startsWith(header) ? command.slice(header.length) : command;
  if (!rest.startsWith(`${IN_COPY}\n`)) return null;
  rest = rest.slice(IN_COPY.length + 1);
  const branch = (): string | null => {
    const found = BRANCH.exec(rest);
    if (found?.[1] === undefined) return null;
    rest = rest.slice(found[0].length);
    return found[1].replaceAll("'\\''", "'");
  };
  const copy = branch();
  if (copy === null) return null;
  if (rest === 'fi') return { folder: null, copy };
  if (!rest.startsWith('else\n')) return null;
  rest = rest.slice('else\n'.length);
  const folder = branch();
  return folder !== null && rest === 'fi' ? { folder, copy } : null;
}

/**
 * `current` with `copy` as what a copy runs: the folder keeps its own text. A copy command that is the
 * saved one as it stands is not wrapped again.
 */
export function withCopyBranch(current: string | null, copy: string): string {
  if (current !== null && current.trim() === copy.trim()) return current;
  const own = current === null ? null : (unfoldCommand(current)?.folder ?? folderCommand(current));
  return foldCommands(own, copy) ?? copy;
}
