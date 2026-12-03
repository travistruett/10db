import { execFile } from 'node:child_process';
import {
  accessSync,
  closeSync,
  constants,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const under = (path: string, root: string): boolean =>
  path === root || path.startsWith(`${root}/`);

/** Directory names of version managers, whose `pnpm` picks a version from the project it runs in. */
export const VERSION_MANAGER_DIRS = [
  'shims',
  'corepack',
  '.volta',
  'volta',
  'fnm',
  'fnm_multishells',
  'asdf',
];

export function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** A script (`#!`) needs an interpreter found through PATH, which a project's own config can steer. */
function isScript(path: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const head = Buffer.alloc(2);
    return readSync(fd, head, 0, 2, 0) === 2 && head.toString('latin1') === '#!';
  } catch {
    return true;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * The version `pnpm` (a path `resolvePnpm` returned) reports, or null when it can't say. It runs from
 * the temp directory, where no project config applies, and with version switching off, so it names
 * itself and not a version a `packageManager` field pins.
 */
export async function readPnpmVersion(
  pnpm: string,
  env: Readonly<Record<string, string>>,
): Promise<string | null> {
  try {
    const { stdout } = await run(pnpm, ['--version'], {
      cwd: tmpdir(),
      env: {
        ...env,
        pnpm_config_manage_package_manager_versions: 'false',
        COREPACK_ENABLE_STRICT: '0',
        COREPACK_ENABLE_AUTO_PIN: '0',
      },
      encoding: 'utf8',
      timeout: 15_000,
    });
    const version = stdout.trim();
    return /^\d+\.\d+\.\d+\S*$/.test(version) ? version : null;
  } catch {
    return null;
  }
}

export function realpathOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * The `pnpm` a worktree install runs, as an absolute path to a real pnpm program the daemon found
 * itself, or null. It lies outside every checkout, is not a script, and neither it nor the path it
 * is reached by is a version manager's (corepack, Volta, fnm, asdf and mise shims all choose the
 * version from the directory they run in). A mise shim is the one exception: it is asked, from the
 * builder's home directory so no project config applies, which program it stands for, and that
 * answer must pass the same checks. Null means no trustworthy pnpm: the caller refuses and does not
 * fall back to whatever `PATH` would run.
 */
export async function resolvePnpm(
  env: Readonly<Record<string, string>>,
  checkouts: readonly string[],
  pin: string | null = null,
): Promise<string | null> {
  const roots = checkouts.map((checkout) => realpathOrSelf(checkout));
  const outside = (path: string): boolean =>
    !roots.some((root) => under(realpathOrSelf(path), root));
  const managed = (path: string): boolean =>
    [path, realpathOrSelf(path)].some((candidate) =>
      candidate.split('/').some((part) => VERSION_MANAGER_DIRS.includes(part)),
    );
  const trustworthy = (path: string): boolean =>
    isAbsolute(path) &&
    basename(realpathOrSelf(path)) === 'pnpm' &&
    executable(path) &&
    outside(path) &&
    !managed(path) &&
    !isScript(path);
  const onPath = (name: string): string[] =>
    (env['PATH'] ?? '')
      .split(delimiter)
      .filter((dir) => isAbsolute(dir) && outside(dir))
      .map((dir) => join(dir, name))
      .filter((path) => executable(path) && outside(path));
  const onThePath = async (): Promise<string | null> => {
    for (const candidate of onPath('pnpm')) {
      if (trustworthy(candidate)) return realpathOrSelf(candidate);
      if (!candidate.split('/').includes('shims')) continue;
      for (const mise of onPath('mise')) {
        try {
          const { stdout } = await run(mise, ['which', 'pnpm'], {
            cwd: homedir(),
            env,
            encoding: 'utf8',
            timeout: 15_000,
          });
          const answer = stdout.trim();
          if (trustworthy(answer)) return realpathOrSelf(answer);
        } catch {
          // mise could not say; the next one, or the next pnpm, may.
        }
      }
    }
    return null;
  };
  const found = await onThePath();
  if (pin === null) return found;
  const have = found === null ? null : await readPnpmVersion(found, env);
  const installs = join(miseDataDir(env), 'installs', 'pnpm');
  const choice = choosePnpm(pin, have, installedVersions(installs));
  if (choice.kind !== 'installed') return found;
  const program = join(installs, choice.version, 'pnpm');
  return trustworthy(program) ? realpathOrSelf(program) : found;
}

/** What `choosePnpm` decides for a project that pins a pnpm. */
export type PnpmChoice =
  /** The pnpm already found is the pin's major (or the only thing there is): run it. */
  | { readonly kind: 'default' }
  /** An installed version of the pin's major is better than the one found. */
  | { readonly kind: 'installed'; readonly version: string }
  /** The pin's major is installed nowhere; the found pnpm is kept and its failure names the pin. */
  | { readonly kind: 'missing' };

const major = (version: string): string => version.split('.', 1)[0] ?? '';

const versionParts = (version: string): number[] => version.split('.').map(Number);

function newer(a: string, b: string): number {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < 3; i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/**
 * Which pnpm a project pinning `pin` (`10.25.0`) should run. The pnpm found keeps its place while it is of
 * the pin's major, since the lockfile format follows the major. Otherwise an installed pnpm of exactly the
 * pin wins, then the newest installed of its major. Pure: `have` is the found pnpm's version, `installed`
 * every version the builder has installed.
 */
export function choosePnpm(
  pin: string,
  have: string | null,
  installed: readonly string[],
): PnpmChoice {
  if (have !== null && major(have) === major(pin)) return { kind: 'default' };
  if (installed.includes(pin)) return { kind: 'installed', version: pin };
  const sameMajor = installed.filter((v) => major(v) === major(pin)).sort(newer);
  const best = sameMajor.at(-1);
  return best === undefined ? { kind: 'missing' } : { kind: 'installed', version: best };
}

/** Where mise keeps what it installed: its data folder, which `MISE_DATA_DIR` or the XDG data home moves. */
export function miseDataDir(env: Readonly<Record<string, string>>): string {
  const explicit = env['MISE_DATA_DIR'];
  if (explicit !== undefined && isAbsolute(explicit)) return explicit;
  const xdg = env['XDG_DATA_HOME'];
  return join(
    xdg !== undefined && isAbsolute(xdg) ? xdg : join(homedir(), '.local', 'share'),
    'mise',
  );
}

/** The exact versions (`10.25.0`, no aliases or pre-releases) installed under a mise `installs/pnpm` folder. */
export function installedVersions(installs: string): string[] {
  try {
    return readdirSync(installs).filter((name) => /^\d+\.\d+\.\d+$/.test(name));
  } catch {
    return [];
  }
}
