import { execFileSync } from 'node:child_process';
import {
  accessSync,
  constants,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';

/** The git and file access a command runs with on this Mac; a relative path is read from `cwd`. */
export function nodeDeps(
  cwd: string,
): Pick<CommandDeps, 'cwd' | 'git' | 'readFile' | 'realpath' | 'fileSize' | 'writeNew'> {
  return {
    cwd,
    git: (args, dir) => {
      try {
        return execFileSync('git', [...args], {
          cwd: dir,
          encoding: 'utf8',
          maxBuffer: 256 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
      } catch {
        return null;
      }
    },
    readFile: (path) => readFileSync(resolve(cwd, path), 'utf8'),
    realpath: (path) => realpathSync(resolve(cwd, path)),
    fileSize: (path) => {
      const found = statSync(resolve(cwd, path), { throwIfNoEntry: false });
      if (found === undefined) throw new TendbError('no such file');
      if (!found.isFile()) throw new TendbError('not a file');
      // A file that cannot be read fails mid-request, where it looks like a lost connection.
      accessSync(resolve(cwd, path), constants.R_OK);
      return found.size;
    },
    writeNew: (path, bytes) => {
      writeFileSync(resolve(cwd, path), bytes, { flag: 'wx' });
    },
  };
}
