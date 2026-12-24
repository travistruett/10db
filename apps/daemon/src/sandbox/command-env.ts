import {
  APP_URL_VARIABLE,
  COMPOSE_PROJECT_VARIABLE,
  COPY_ID_VARIABLE,
  COPY_NAME_VARIABLE,
  PLACE_VARIABLE,
  Place,
  composeProjectFor,
  type CopyId,
  type CopyName,
} from '@10db/contracts';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { laneMiseConfig } from './mise-config';
import { packageCacheEnv } from './package-cache';
import { isEqualOrUnder } from './protected-reads';

/** Reads a copy's readable name by its id; null for a copy that has none. */
export type CopyNameOf = (copyId: CopyId) => CopyName | null;

/** For a caller that runs no copy of 10db's own, so there is no name to read. */
export const noCopyName: CopyNameOf = () => null;

/**
 * `env` with the place, the copy id, the copy's name and its compose project set to those of `copyId`, or with the place
 * `folder` and none of the others when it is null: a value the project's env or a server's own `env`
 * set never survives, so one command never reads another copy's or the folder's database. Apply it
 * last.
 */
export function withCopyId(
  env: Readonly<Record<string, string>>,
  copyId: CopyId | null,
  nameOf: CopyNameOf,
): Record<string, string> {
  const rest = Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        name !== COPY_ID_VARIABLE &&
        name !== COPY_NAME_VARIABLE &&
        name !== PLACE_VARIABLE &&
        name !== COMPOSE_PROJECT_VARIABLE,
    ),
  );
  if (copyId === null) return { ...rest, [PLACE_VARIABLE]: Place.Folder };
  const copyName = nameOf(copyId);
  return {
    ...rest,
    [PLACE_VARIABLE]: Place.Copy,
    [COPY_ID_VARIABLE]: copyId,
    [COMPOSE_PROJECT_VARIABLE]: composeProjectFor(copyId, copyName),
    ...(copyName === null ? {} : { [COPY_NAME_VARIABLE]: copyName }),
  };
}

/** The variable a dev server reads its port from. */
const PORT_VARIABLE = 'PORT';

/**
 * `env` without any inherited `PORT` or app address, then with both set for the app when `app` is given:
 * its port and address, `http://127.0.0.1:<port>` when only the port is known.
 */
export function withAppEnv(
  env: Readonly<Record<string, string>>,
  app: { readonly port: number; readonly url?: string } | null,
): Record<string, string> {
  const rest = Object.fromEntries(
    Object.entries(env).filter(([name]) => name !== PORT_VARIABLE && name !== APP_URL_VARIABLE),
  );
  if (app === null) return rest;
  return {
    ...rest,
    [PORT_VARIABLE]: String(app.port),
    [APP_URL_VARIABLE]: app.url ?? `http://127.0.0.1:${String(app.port)}`,
  };
}

/** What a run says about the app and copy it is for. */
export interface RunTarget {
  /** The copy the run is for; absent or null for any other. */
  readonly copyId?: CopyId | null;
  /** The port of a copy's app, whose address is then `http://127.0.0.1:<port>`. */
  readonly appPort?: number;
  /**
   * The address a start, sign-in or teardown command is told, with its port as `PORT`. Like every other
   * command, it gets a copy id only in a copy: outside one the variable is unset, never empty, so a check of
   * whether it is set and a check of whether it is empty agree.
   */
  readonly appUrl?: string;
}

const portOf = (url: string): number => {
  const parsed = new URL(url);
  if (parsed.port !== '') return Number(parsed.port);
  return parsed.protocol === 'https:' ? 443 : 80;
};

/**
 * `env` with the variables that name a run's app and copy. Apply it last, so neither the project's env nor
 * the daemon's own can name another app's port or another copy.
 */
export function withRunTarget(
  env: Readonly<Record<string, string>>,
  target: RunTarget,
  nameOf: CopyNameOf,
): Record<string, string> {
  const { appUrl, appPort } = target;
  const app =
    appUrl !== undefined
      ? { port: portOf(appUrl), url: appUrl }
      : appPort === undefined
        ? null
        : { port: appPort };
  return withCopyId(app === null ? env : withAppEnv(env, app), target.copyId ?? null, nameOf);
}

/**
 * The ports a copy that is not a pass's is given, below the range the system hands out, where a pass's port comes
 * from: 49152 and up on macOS, 32768 and up on Linux, where CI runs. Linux refuses to listen on a port an outgoing
 * connection holds, or held in the last minute, so a port in its range fails an app's start now and then.
 */
const COPY_APP_PORTS = { first: 20_000, count: 12_000 } as const;

/**
 * The port a local or pull-request copy's app is asked to serve on. It is read from the copy's id,
 * so every run of the copy's commands names the same one, across a daemon restart too: a second run
 * finds the app the first started, and the teardown reads the port the app had. A pass's copy keeps
 * the free port 10db picked for it instead.
 */
export function copyAppPort(copyId: CopyId): number {
  return COPY_APP_PORTS.first + (Number.parseInt(copyId, 16) % COPY_APP_PORTS.count);
}

/** Set for every sandboxed command, so a test that can't run in a sandbox can skip. */
const SANDBOX_MARKER = 'TENDB_SANDBOX';

/**
 * `env` without the variables whose value names the lane's temp dir or a path in it. The sandboxed
 * shell sets all of them, from the env file; Claude Code and the git it runs, outside the sandbox,
 * get only these. A lane can write its temp dir, so a tool outside the sandbox that read a variable
 * pointing there would read or run what the lane wrote: mise's `[env] _.source` in its config, the
 * file xcrun execs, git's and Claude Code's own config under `XDG_CONFIG_HOME`, cargo's
 * `rustc-wrapper`.
 */
export function withoutTempDirPaths(
  env: Readonly<Record<string, string>>,
  tmpDir: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(([, value]) => !isEqualOrUnder(value, tmpDir)),
  );
}

/**
 * Makes `<cargoHome>/bin` a link to the builder's `~/.cargo/bin`. mise links its rust installs to the
 * rustup proxies there and counts an install as present only when the link leads to the proxy dir of
 * the `CARGO_HOME` it sees; with `CARGO_HOME` in the temp dir it would take every rust install for
 * missing and try to install it. cargo reads no config, credentials or registry from `bin`, and the
 * sandbox keeps `~/.cargo/bin` read-only, so a `cargo install` into the default root fails (use
 * `--root`). With no `~/.cargo/bin` there is nothing to link and the cargo home stays as it was.
 */
function linkRustupProxies(cargoHome: string, home: string): void {
  const proxies = join(home, '.cargo', 'bin');
  if (!existsSync(proxies)) return;
  mkdirSync(cargoHome, { recursive: true, mode: 0o700 });
  symlinkSync(proxies, join(cargoHome, 'bin'));
}

/**
 * Prepares a sandbox's own temp dir for the commands that run in it, and returns the variables they
 * need on top of the allowlisted env: package caches inside the temp dir, a global mise config of the
 * builder's tool versions only, git with no global config and no optional locks, and the sandbox
 * marker. Lanes and gate runs get the same set; a lane's session env leaves out `withoutTempDirPaths`'s.
 */
export function prepareCommandEnv(
  tmpDir: string,
  home: string,
  env: Readonly<Record<string, string>>,
): Record<string, string> {
  // The builder's global tool versions and nothing else, so neither the global config's `[env]`
  // nor its age key reaches a sandboxed command.
  const miseConfigDir = join(tmpDir, 'mise');
  mkdirSync(miseConfigDir, { mode: 0o700 });
  const miseConfigFile = join(miseConfigDir, 'config.toml');
  writeFileSync(miseConfigFile, laneMiseConfig(home, env), { mode: 0o600 });
  const caches = packageCacheEnv(join(tmpDir, 'cache'));
  linkRustupProxies(caches['CARGO_HOME'] ?? '', home);
  return {
    // Inside the temp dir: a cache can hold code a later install runs, so no two sandboxes share
    // one, and it goes with the temp dir.
    ...caches,
    MISE_CONFIG_DIR: miseConfigDir,
    MISE_GLOBAL_CONFIG_FILE: miseConfigFile,
    // mise's system config moves to the sandbox's own dir too, where none exists.
    MISE_SYSTEM_DIR: miseConfigDir,
    MISE_SYSTEM_CONFIG_FILE: join(miseConfigDir, 'system.toml'),
    // mise records each config file it loads under its state dir, which a sandbox reads but can't
    // write, and warns on every command when the write is refused. The warning is the only effect;
    // errors still show.
    MISE_LOG_LEVEL: 'error',
    // Apple's `/usr/bin/git` and `make` are xcrun shims that cache their tool lookup in a file in
    // the per-user Darwin temp dir, which a sandbox can't write; each call then prints an error and
    // repeats the lookup. xcrun creates the cache where this names it.
    xcrun_db: join(tmpDir, 'xcrun_db'),
    // An exception to keeping git config variables: the builder's global config can name hooks,
    // credential helpers and includes the sandboxed git would run or read.
    GIT_CONFIG_GLOBAL: '/dev/null',
    // A sandboxed git reads only: a status never refreshes the index it can't write.
    GIT_OPTIONAL_LOCKS: '0',
    // An empty config home of its own: git and the rest find no config there, where the builder's
    // would be denied. git's default ignore file otherwise warns on every call, and gitleaks takes
    // any warning from git as a failed scan and reports no leaks.
    XDG_CONFIG_HOME: join(tmpDir, 'config'),
    [SANDBOX_MARKER]: '1',
  };
}
