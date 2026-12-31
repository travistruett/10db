import { join } from 'node:path';
import { isLink } from '../guard';
import { isSandboxPath, spellings } from './profile';
import { realOrSelf } from './real-or-self';

/**
 * What a project's Docker switch opens for its gate and lanes. Docker can mount any host folder into
 * a container, so a command with the socket reaches outside the sandbox; the builder turns it on per
 * project (or 10db does, and says so), and nothing here is read for a project with it off.
 */
export interface DockerAccess {
  /** The engine sockets a command may connect to, each spelled as written and by its real path. */
  readonly sockets: readonly string[];
  /** What the CLI and its compose plugin read: exact files and dirs, never `~/.docker` whole. */
  readonly reads: readonly string[];
  /**
   * The builder state buildx reads and writes on every build (current, instances, refs, activity):
   * `~/.docker/buildx` only. Each is in `reads` too, since a write grant opens nothing for reading.
   */
  readonly writes: readonly string[];
}

/** Where Docker Desktop, Colima, OrbStack and Rancher Desktop put the engine's socket. */
function knownSockets(home: string): string[] {
  return [
    '/var/run/docker.sock',
    join(home, '.docker', 'run', 'docker.sock'),
    join(home, '.colima', 'default', 'docker.sock'),
    join(home, '.orbstack', 'run', 'docker.sock'),
    join(home, '.rd', 'docker.sock'),
  ];
}

/** The path of a `unix://` `DOCKER_HOST`; null for any other host. */
function hostSocket(env: Readonly<Record<string, string>>): string | null {
  const match = /^unix:\/\/(\/.+)$/.exec(env['DOCKER_HOST'] ?? '');
  return match?.[1] ?? null;
}

/**
 * buildx's builder state under `docker`, as written and under the real path of `docker`. A lane
 * holds the write grant on this directory, so it can put a link in its place; the link's target is
 * never resolved, and a `buildx` that is a link opens nothing, or a lane would choose what the next
 * profile opens. Opened whether or not it exists yet: buildx makes it on its first build.
 */
function buildxState(docker: string): string[] {
  const paths = [...new Set(spellings(docker).map((dir) => join(dir, 'buildx')))];
  return paths.some(isLink) ? [] : paths.filter(isSandboxPath);
}

/**
 * The sockets, reads and writes for a project with Docker on. Of `~/.docker`, `config.json` is the
 * one file read (the CLI finds the engine's context and plugins there; its `auths` stay read-only),
 * `buildx` the one directory written, and `cli-plugins`, `contexts` and `bin` are read; nothing else
 * there opens. Docker already reaches the whole host, so these add nothing the socket does not.
 */
export function dockerAccess(home: string, env: Readonly<Record<string, string>>): DockerAccess {
  const named = hostSocket(env);
  const sockets = [...knownSockets(home), ...(named === null ? [] : [named])]
    .flatMap(spellings)
    .filter(isSandboxPath);
  const docker = join(home, '.docker');
  const writes = buildxState(docker);
  const reads = [
    '/Applications/Docker.app',
    // OrbStack links /usr/local/bin/docker and the compose and buildx plugins into its bundle.
    '/Applications/OrbStack.app/Contents/MacOS/xbin',
    // OrbStack installed without admin rights: its docker link and a bundle in ~/Applications.
    join(home, '.orbstack', 'bin', 'docker'),
    join(home, 'Applications', 'OrbStack.app', 'Contents', 'MacOS', 'xbin'),
    '/usr/local/lib/docker',
    join(docker, 'config.json'),
    join(docker, 'cli-plugins'),
    join(docker, 'contexts'),
    // Docker Desktop's user install links its CLIs here, into its bundle.
    join(docker, 'bin'),
  ].flatMap(spellings);
  // A config the CLI hasn't made yet (before a first `docker login`) opens under a linked ~/.docker's
  // real path too, so the credential-store deny of that spelling is lifted with the written one.
  const config = realOrSelf(join(docker, 'config.json'));
  return {
    sockets: [...new Set(sockets)],
    reads: [...new Set([...[...reads, config].filter(isSandboxPath), ...writes])],
    writes,
  };
}

/**
 * What a sandboxed command with Docker on is given: the engine fetches a registry's token itself. The Docker CLI
 * would fetch it from inside the sandbox, where macOS can't check a certificate for it (`x509: OSStatus -26276`),
 * and every build from a public image would fail there.
 */
export const DOCKER_COMMAND_ENV = { BUILDKIT_NO_CLIENT_TOKEN: '1' } as const;

/** The names a Docker command reads to find its engine and compose project. */
const DOCKER_NAMES: ReadonlySet<string> = new Set(['DOCKER_HOST', 'DOCKER_CONTEXT']);
const DOCKER_PREFIX = 'COMPOSE_';
// A name that reads like a credential stays out even under these.
const SECRET_LOOKING = /TOKEN|AUTH|SECRET|PASSWORD|PASSWD|KEY|CREDENTIAL|COOKIE|SESSION/i;

/**
 * The names in `env` a sandboxed command with Docker on may inherit beyond the usual allowlist.
 * `DOCKER_CONFIG` is left out: it names a directory the CLI would read and run plugins from.
 */
export function dockerEnvNames(env: Readonly<Record<string, string>>): string[] {
  return Object.keys(env).filter(
    (name) =>
      !SECRET_LOOKING.test(name) && (DOCKER_NAMES.has(name) || name.startsWith(DOCKER_PREFIX)),
  );
}
