import { parseProjectFile, type ProjectConfig, type ProjectFileActions } from '@10db/contracts';
import { z } from 'zod';
import { packageManagerOf, readFolderFiles, type FolderFiles } from '../folders';
import { parseRules } from '../trust';

// The names a repository gives a project's three app commands: a make target, else a package.json script.
// Files are only read, never run. `down`, `dev` and `start` are never taken: `down` stops the builder's
// own stack, and a dev server never returns.

/** A project's commands for its app, by the setting each fills. */
export interface AppCommands {
  readonly appStartCommand: string | null;
  readonly devLoginCommand: string | null;
  readonly copyTeardownCommand: string | null;
}

const NAMES = {
  appStartCommand: { targets: ['up', 'dev-up'], scripts: ['up', 'dev:up'] },
  devLoginCommand: { targets: ['dev-login'], scripts: ['dev-login', 'dev:login'] },
  copyTeardownCommand: { targets: ['copy-teardown'], scripts: ['copy-teardown', 'copy:teardown'] },
} as const satisfies Record<
  keyof AppCommands,
  { readonly targets: readonly string[]; readonly scripts: readonly string[] }
>;

const PackageJson = z.looseObject({
  scripts: z.record(z.string(), z.string()).optional(),
  packageManager: z.string().optional(),
});

/**
 * A new project's settings with each command its input left empty taken from the repository's names.
 * Copies run an app of their own only when the repository names both what starts one and what tears it
 * down: a start command alone may be the one that restarts the builder's own stack.
 */
export async function withConventionalCommands(config: ProjectConfig): Promise<ProjectConfig> {
  const found = conventionalCommands(await readFolderFiles(config.repoPath));
  const ownStart = config.appStartCommand === null && found.appStartCommand !== null;
  const ownTeardown = config.copyTeardownCommand === null && found.copyTeardownCommand !== null;
  return {
    ...config,
    appStartCommand: config.appStartCommand ?? found.appStartCommand,
    devLoginCommand: config.devLoginCommand ?? found.devLoginCommand,
    copyTeardownCommand: config.copyTeardownCommand ?? found.copyTeardownCommand,
    copiesRunApp: config.copiesRunApp || (ownStart && ownTeardown),
  };
}

/**
 * The `10db.json` text naming each command found as its action, ready to commit; null when nothing was
 * found. It is checked against the schema 10db reads it with, so a proposal is never a file 10db refuses.
 */
export function projectFileFor(found: AppCommands): string | null {
  const actions: ProjectFileActions = {
    ...(found.appStartCommand === null
      ? {}
      : { app: { name: 'Start the app', command: found.appStartCommand } }),
    ...(found.devLoginCommand === null
      ? {}
      : { signIn: { name: 'Sign in', command: found.devLoginCommand } }),
    ...(found.copyTeardownCommand === null
      ? {}
      : { teardown: { name: 'Remove the copy', command: found.copyTeardownCommand } }),
  };
  if (Object.keys(actions).length === 0) return null;
  const text = `${JSON.stringify({ actions }, null, 2)}\n`;
  return parseProjectFile(text).problem === null ? text : null;
}

export function conventionalCommands(
  files: Pick<FolderFiles, 'makefile' | 'packageJson' | 'lockfiles'>,
): AppCommands {
  const rules = parseRules(files.makefile ?? '');
  const parsed = PackageJson.safeParse(files.packageJson);
  const scripts = parsed.success ? (parsed.data.scripts ?? {}) : {};
  const manager = packageManagerOf(
    parsed.success ? parsed.data.packageManager : undefined,
    files.lockfiles,
  );
  const named = (names: (typeof NAMES)[keyof AppCommands]): string | null => {
    const target = names.targets.find((name) => rules.has(name));
    if (target !== undefined) return `make ${target}`;
    const script = names.scripts.find((name) => Object.hasOwn(scripts, name));
    // Always `run`: `pnpm up` and `yarn up` are the managers' own upgrade commands.
    return script === undefined ? null : `${manager} run ${script}`;
  };
  return {
    appStartCommand: named(NAMES.appStartCommand),
    devLoginCommand: named(NAMES.devLoginCommand),
    copyTeardownCommand: named(NAMES.copyTeardownCommand),
  };
}
