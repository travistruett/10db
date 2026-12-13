import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appDirIn, connectionFrom, httpApi } from './connection';
import { runCommand } from './commands';
import { discover } from './discovery';
import { skillVersionIn } from './skill-version';
import { TendbError, UnknownCommandError } from './errors';

try {
  const argv = process.argv.slice(2);
  const conn = () => connectionFrom(appDirIn(homedir()), (path) => readFileSync(path, 'utf8'));
  const version = skillVersionIn(() => readFileSync(join(import.meta.dirname, 'VERSION'), 'utf8'));
  // Help and the version are answered before anything can reach the app, git or a file of the builder's.
  const about = discover(argv, version);
  if (about !== null) console.log(about);
  else
    await runCommand(argv, {
      // The connection is read per call, as the first call is the first need of it.
      api: (method, path, body) => httpApi(conn(), version.version)(method, path, body),
      out: (line) => {
        console.log(line);
      },
      cwd: process.cwd(),
      git: (args, cwd) => {
        try {
          return execFileSync('git', [...args], {
            cwd,
            encoding: 'utf8',
            maxBuffer: 256 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'ignore'],
          });
        } catch {
          return null;
        }
      },
      readFile: (path) => readFileSync(path, 'utf8'),
      realpath: (path) => realpathSync(path),
      fileSize: (path) => {
        const found = statSync(path, { throwIfNoEntry: false });
        if (found === undefined) throw new TendbError('no such file');
        if (!found.isFile()) throw new TendbError('not a file');
        return found.size;
      },
    });
} catch (e) {
  console.error(
    e instanceof TendbError
      ? e.message
      : `Unexpected error: ${e instanceof Error ? e.message : String(e)}`,
  );
  process.exit(e instanceof UnknownCommandError ? 2 : 1);
}
