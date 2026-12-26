import { execFile } from 'node:child_process';
import { delimiter, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { executable } from '../git';
import { newestVersion, nodeSatisfies } from './node-range';
import type { NodePin } from './node-pin';
import {
  installedVersions,
  miseDataDir,
  realpathOrSelf,
  under,
  VERSION_MANAGER_DIRS,
} from './pnpm-binary';

const run = promisify(execFile);

/** What `chooseNode` decides for a project that pins a node. */
export type NodeChoice =
  /** A node mise installed is in the pin: run it. */
  | { readonly kind: 'installed'; readonly version: string }
  /** The node first on the PATH is in the pin: nothing to change. */
  | { readonly kind: 'default' }
  /** No node in the pin is installed or on the PATH. */
  | { readonly kind: 'missing' };

/**
 * Which node a project pinning `spec` should install with. The newest installed one in the pin wins
 * over the PATH's, since the PATH's (or a version manager's shim, which reads the global setting) is not
 * the project's choice. Pure: `pathVersion` is the node first on the PATH, `installed` every version
 * mise installed.
 */
export function chooseNode(
  spec: string,
  pathVersion: string | null,
  installed: readonly string[],
): NodeChoice {
  const best = newestVersion(installed.filter((version) => nodeSatisfies(version, spec)));
  if (best !== undefined) return { kind: 'installed', version: best };
  if (pathVersion !== null && nodeSatisfies(pathVersion, spec)) return { kind: 'default' };
  return { kind: 'missing' };
}

/** The node an install runs on: a folder to put first on its PATH, or the PATH as it is. */
export type NodeResolution =
  | { readonly kind: 'default' }
  | { readonly kind: 'installed'; readonly binDir: string }
  | { readonly kind: 'missing' };

/** The version `node` (an absolute path) reports, run from the temp directory; null when it can't say. */
async function readNodeVersion(
  node: string,
  env: Readonly<Record<string, string>>,
): Promise<string | null> {
  try {
    const { stdout } = await run(node, ['--version'], {
      cwd: tmpdir(),
      env,
      encoding: 'utf8',
      timeout: 15_000,
    });
    return /^v(\d+\.\d+\.\d+)$/.exec(stdout.trim())?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * The node a worktree install runs on for a project pinning `pin`: the bin folder of a node mise
 * installed, found by the daemon in its own data folder, or the PATH as it is when its node is in the
 * pin, or missing. Each node must be a real program outside every checkout, reached by no version
 * manager's shim (those read the project's config from the folder they run in). With no pin the PATH
 * stays as it is.
 */
export async function resolveNode(
  env: Readonly<Record<string, string>>,
  checkouts: readonly string[],
  pin: NodePin | null,
): Promise<NodeResolution> {
  if (pin === null) return { kind: 'default' };
  const roots = checkouts.map((checkout) => realpathOrSelf(checkout));
  const trustworthy = (path: string): boolean =>
    isAbsolute(path) &&
    executable(path) &&
    !roots.some((root) => under(realpathOrSelf(path), root)) &&
    ![path, realpathOrSelf(path)].some((candidate) =>
      candidate.split('/').some((part) => VERSION_MANAGER_DIRS.includes(part)),
    );
  const installs = join(miseDataDir(env), 'installs', 'node');
  const ready = installedVersions(installs).filter((version) =>
    trustworthy(join(installs, version, 'bin', 'node')),
  );
  // Mise's installs decide first, so the choice never rests on the folder the PATH's node runs from.
  const installed = chooseNode(pin.spec, null, ready);
  if (installed.kind === 'installed')
    return { kind: 'installed', binDir: join(installs, installed.version, 'bin') };
  const first = (env['PATH'] ?? '')
    .split(delimiter)
    .map((dir) => join(dir, 'node'))
    .find((candidate) => trustworthy(candidate));
  const pathVersion = first === undefined ? null : await readNodeVersion(first, env);
  return chooseNode(pin.spec, pathVersion, []).kind === 'default'
    ? { kind: 'default' }
    : { kind: 'missing' };
}
