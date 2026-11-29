import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
// Aliased: the bundle's banner declares its own `createRequire`.
import { createRequire as requireFrom } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createGateSandbox, singleQuoted, type GateSandboxDeps } from '../sandbox';
import type { DoorLaunch } from './door-host';

/**
 * The arguments node runs the door with. From source the entry is TypeScript and runs under tsx,
 * named by its file, since the door's folder has no `node_modules` to find it in.
 */
function doorArgs(entry: string, dir: string): string[] {
  const loader = entry.endsWith('.ts')
    ? ['--import', pathToFileURL(requireFrom(import.meta.filename).resolve('tsx')).href]
    : [];
  return [...loader, entry, dir];
}

/** The nearest folder at or above `from` that holds `name`, or null. */
function folderWith(from: string, name: string): string | null {
  let dir = from;
  while (!existsSync(join(dir, name))) {
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return dir;
}

/**
 * What tsx reads to run a source entry: the entry's folder, its package's manifest, tsconfig and
 * `node_modules`, the workspace's, and the contracts package. Never the workspace itself: a dev
 * daemon's data dir lies in it, and srt would close the door's folder there again.
 */
function sourceReads(entry: string): string[] {
  const pkg = folderWith(dirname(entry), 'package.json') ?? dirname(entry);
  const workspace = folderWith(pkg, 'pnpm-workspace.yaml') ?? pkg;
  return [
    dirname(entry),
    join(pkg, 'package.json'),
    join(pkg, 'tsconfig.json'),
    join(pkg, 'node_modules'),
    join(pkg, 'node_modules', '@10db', 'contracts'),
    join(workspace, 'package.json'),
    join(workspace, 'tsconfig.base.json'),
    join(workspace, 'node_modules'),
  ].filter((path) => existsSync(path));
}

/** What the door's program reads: node, and the bundle's one file or, from source, what tsx needs. */
function programReads(entry: string, node: string): string[] {
  const files = [node, ...(entry.endsWith('.ts') ? sourceReads(entry) : [entry])];
  return [...new Set(files.flatMap((path) => [path, realpathSync(path)]))];
}

/** Resolves once the child is running, or rejects with why it could not start. */
function spawned(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
}

/**
 * The door under the gate's sandbox (srt and Seatbelt): its folder is the run's checkout, readable,
 * writable and the one place it may bind a socket; loopback is open so it can reach the preview
 * servers its table names; it reads node and its own program and nothing else outside the system
 * reads. The env is empty: the key comes on stdin.
 */
export function gateDoorLaunch(deps: Omit<GateSandboxDeps, 'gitDirs'>): DoorLaunch {
  const sandbox = createGateSandbox({
    ...deps,
    // The folder is no repository: its `.git` names nothing, and stays closed to writes.
    gitDirs: (repoPath) =>
      Promise.resolve({ gitDir: join(repoPath, '.git'), commonDir: join(repoPath, '.git') }),
  });
  return async ({ entry, dir }) => {
    const run = await sandbox.forRun({
      project: { repoPath: dir, sandboxLoopback: true },
      env: {},
      rules: [],
      checkouts: [],
      command: ['exec', ...[deps.runtime.node, ...doorArgs(entry, dir)].map(singleQuoted)].join(
        ' ',
      ),
      ownFolder: { programReads: programReads(entry, deps.runtime.node) },
    });
    // srt's debug log is for a gate's refused hosts; the door has none to name.
    const env = Object.fromEntries(
      Object.entries(run.env).filter(([name]) => name !== 'SRT_DEBUG'),
    );
    const child = spawn(run.file, [...run.args], {
      cwd: run.cwd,
      env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    try {
      await spawned(child);
    } catch (error) {
      await run.dispose().catch(() => undefined);
      throw error;
    }
    return { child, dispose: () => run.dispose() };
  };
}
