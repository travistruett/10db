import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { clientFromEnv, sentFrom } from './agent-client';
import { appDirIn, connectionFrom, httpExchange, jsonApi, type Exchange } from './connection';
import { runCommand } from './commands';
import { discover } from './discovery';
import { failureText, UnknownCommandError } from './errors';
import { nodeDeps } from './node-deps';
import { skillVersionIn } from './skill-version';

try {
  const argv = process.argv.slice(2);
  const version = skillVersionIn(() => readFileSync(join(import.meta.dirname, 'VERSION'), 'utf8'));
  // The connection is read per call, as the first call is the first need of it.
  const exchange: Exchange = sentFrom(clientFromEnv(process.env), (call) =>
    httpExchange(
      connectionFrom(appDirIn(homedir()), (path) => readFileSync(path, 'utf8')),
      version.version,
    )(call),
  );
  // Help and the version are answered before anything can reach the app, git or a file of the builder's.
  const about = discover(argv, version);
  if (about !== null) console.log(about);
  else
    await runCommand(argv, {
      exchange,
      api: jsonApi(exchange),
      readInput: () => readFileSync(process.stdin.fd, 'utf8'),
      out: (line) => {
        console.log(line);
      },
      ...nodeDeps(process.cwd()),
    });
} catch (e) {
  console.error(failureText(e));
  process.exit(e instanceof UnknownCommandError ? 2 : 1);
}
