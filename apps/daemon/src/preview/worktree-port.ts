// A worktree's preview runs the project's preview command on a port of its own. Most dev servers read
// `PORT`; one that takes its port on its command line names the app address's port there, so that number
// is moved too. A command that sets its port some other way still serves the shared port, which the
// caller finds when nothing answers at the new one.

/** The variable a dev server reads its port from by convention. */
const PORT_VARIABLE = 'PORT';

/** The app address with its port moved to `port`: the same scheme and host. */
export function addressOnPort(appUrl: string, port: number): string {
  const url = new URL(appUrl);
  url.port = String(port);
  return url.origin;
}

/**
 * The preview command run on `port`: `PORT` exported first, and every whole occurrence of the app
 * address's own port in the command moved to `port`. An address with no port names none to move.
 */
export function commandOnPort(command: string, appUrl: string, port: number): string {
  const from = new URL(appUrl).port;
  const moved =
    from === ''
      ? command
      : command.replace(new RegExp(`(?<!\\d)${from}(?!\\d)`, 'g'), String(port));
  return `export ${PORT_VARIABLE}=${String(port)}\n${moved}`;
}
