/** `command` as one shell word run by its own shell, so nothing in it ends the line around it. */
export const inOwnShell = (command: string): string =>
  `sh -c '${command.replaceAll("'", "'\\''")}'`;
