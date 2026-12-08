import { COPY_ID_VARIABLE } from './local-copy';

// A project has one command to start its app, one to sign in and one to tear a copy down. Each is told
// which copy it runs for (`TENDB_COPY_ID`, empty in the builder's own folder), where the app answers
// (`TENDB_APP_URL`) and the port (`PORT`), and adapts by itself.

/**
 * The start command a copy runs for its own app, or null when copies run none: their pictures are then
 * taken at the project's app, once the work is there.
 */
export function copyStartCommand(project: {
  readonly copiesRunApp: boolean;
  readonly appStartCommand: string | null;
}): string | null {
  return project.copiesRunApp ? project.appStartCommand : null;
}

/** The first line of a command that does something only in a copy: nothing runs it in the folder. */
export const COPY_ONLY_HEADER = '# 10db: only a copy runs this';

/** Whether a command does nothing outside a copy, so the folder has no command of this kind. */
export function isCopyOnlyCommand(command: string): boolean {
  return command.startsWith(`${COPY_ONLY_HEADER}\n`);
}

const IN_COPY = `if [ -n "\${${COPY_ID_VARIABLE}:-}" ]; then`;

/** `command` as one shell word run by its own shell, so nothing in it ends the branch around it. */
const inOwnShell = (command: string): string => `  sh -c '${command.replaceAll("'", "'\\''")}'`;

/**
 * One command that runs `copy` in a copy and `folder` anywhere else. With no copy variant, or one that
 * is the folder's own, the folder's command is returned as it is. The migration that folded the stored
 * pairs writes the same text.
 */
export function foldCommands(folder: string | null, copy: string | null): string | null {
  if (copy === null || copy === folder) return folder;
  if (folder === null) return [COPY_ONLY_HEADER, IN_COPY, inOwnShell(copy), 'fi'].join('\n');
  return [IN_COPY, inOwnShell(copy), 'else', inOwnShell(folder), 'fi'].join('\n');
}
