import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BatchDto, ProjectDto } from '@10db/contracts';
import type { Git } from '../git';
import type { WorktreeDependenciesDeps } from './worktree-dependencies';

/**
 * A directory made by a generator, never merged by hand (10db's root AGENTS.md): the workspace
 * package whose `generate` script makes it, and where that package's manifest is.
 */
export interface Generated {
  readonly dir: string;
  readonly manifest: string;
  readonly name: string;
}

/**
 * 10db's own generated directories, in the order they are generated: the database package reads the
 * contracts. They count in a project only where its manifests name these packages (`generatedIn`):
 * in any other project the same paths are just files.
 */
export const GENERATED: readonly Generated[] = [
  {
    dir: 'packages/contracts/generated/',
    manifest: 'packages/contracts/package.json',
    name: '@10db/contracts',
  },
  { dir: 'packages/db/drizzle/', manifest: 'packages/db/package.json', name: '@10db/db' },
];

/** The generated directory that holds a drizzle journal: its package numbers what it makes. */
export const MIGRATIONS_DIR = 'packages/db/drizzle/';

/** A batch's own migration, re-created after the base's in place of the file the merge dropped. */
export interface CarriedMigration {
  /** Its tag on the branch (`0042_add_x`). */
  readonly tag: string;
  /** Its tag without the number: the `--name` that makes it again. */
  readonly name: string;
  /** Authored by hand from a stub the generator wrote, so its SQL is not the generator's. */
  readonly custom: boolean;
}

/** A manifest past this is not a workspace package's: it is not read. */
const MANIFEST_MAX_BYTES = 256 * 1024;

/** Whether `manifest`, a package.json's text, is the package that makes `generated` with a generate script. */
export function makesDir(generated: Generated, manifest: string | null): boolean {
  if (manifest === null) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifest);
  } catch {
    return false;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
  const { name, scripts } = parsed as { name?: unknown; scripts?: unknown };
  if (name !== generated.name || typeof scripts !== 'object' || scripts === null) return false;
  return typeof (scripts as { generate?: unknown }).generate === 'string';
}

/**
 * The generated directories of the project checked out at `repo`: those whose package makes them in
 * each of `revs`, read from the commits, so nothing uncommitted counts.
 */
async function ownGeneratedIn(
  git: Pick<Git, 'fileAt'>,
  repo: string,
  revs: readonly string[],
): Promise<string[]> {
  const dirs: string[] = [];
  for (const generated of GENERATED) {
    const manifests = await Promise.all(
      revs.map(async (rev) => {
        const found = await git.fileAt(repo, rev, generated.manifest, MANIFEST_MAX_BYTES);
        return found.kind === 'file' ? found.text : null;
      }),
    );
    if (manifests.every((manifest) => makesDir(generated, manifest))) dirs.push(generated.dir);
  }
  return dirs;
}

/**
 * Every generated path of the project checked out at `repo`: 10db's own directories where their
 * packages make them (`ownGeneratedIn`), and the files and folders the project declares, which count
 * in every revision. The declared ones are rebuilt only by the project's regenerate command.
 */
export async function generatedFor(
  git: Pick<Git, 'fileAt'>,
  project: Pick<ProjectDto, 'generatedPaths'>,
  repo: string,
  revs: readonly string[],
): Promise<string[]> {
  const own = await ownGeneratedIn(git, repo, revs);
  return [...own, ...project.generatedPaths.filter((path) => !own.includes(path))];
}

/** The declared paths among `dirs`: those no package of 10db's makes. */
const declaredIn = (dirs: readonly string[]): string[] =>
  dirs.filter((dir) => !GENERATED.some((g) => g.dir === dir));

const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * The command that regenerates `dirs`: each one's package's `generate` script, with the pnpm the
 * daemon resolved (`pnpm`, an absolute path outside every checkout). Like the install, the program
 * is fixed here and the repository's own config can't choose it. A filter that matches no package
 * fails the command: pnpm would otherwise run nothing and exit 0. `migrations` replaces the plain run
 * of the migrations package with one run per migration, in order, each under its own name.
 */
export function generateCommand(
  pnpm: string,
  dirs: readonly string[],
  migrations: readonly CarriedMigration[] = [],
): string {
  const env =
    'pnpm_config_manage_package_manager_versions=false COREPACK_ENABLE_STRICT=0 COREPACK_ENABLE_AUTO_PIN=0';
  return GENERATED.filter((g) => dirs.includes(g.dir))
    .flatMap((g) => {
      const run = `${env} ${quoted(pnpm)} --filter ${quoted(g.name)} --fail-if-no-match generate`;
      if (g.dir !== MIGRATIONS_DIR || migrations.length === 0) return [run];
      return migrations.map(
        ({ name, custom }) => `${run}${custom ? ' --custom' : ''} --name ${quoted(name)}`,
      );
    })
    .join(' && ');
}

export type Regeneration =
  /** The generators ran; their files are in the worktree, uncommitted. */
  | { readonly kind: 'done'; readonly logPath: string }
  | {
      readonly kind: 'failed';
      readonly exitCode: number;
      readonly timedOut: boolean;
      readonly tail: string;
      readonly logPath: string;
    }
  /** Shutdown stopped it. */
  | { readonly kind: 'aborted' };

export interface WorktreeGenerators {
  /**
   * Runs the generators of `dirs` in the batch's worktree: the package generators of 10db's own
   * directories (`GENERATED`), then, for any other path, the project's regenerate command.
   */
  regenerate(input: {
    readonly batch: BatchDto;
    readonly project: ProjectDto;
    readonly path: string;
    readonly dirs: readonly string[];
    /** The batch's own migrations to re-create in order, instead of one plain run of the generator. */
    readonly migrations?: readonly CarriedMigration[];
    readonly signal: AbortSignal;
  }): Promise<Regeneration>;
}

/**
 * Runs a worktree's generators under the gate's sandbox, as the install is run: the repository's
 * scripts execute, so nothing from it runs outside the sandbox, and it can write only the worktree
 * and the run's temp dir. Its files are left uncommitted for the caller to commit.
 */
export function createWorktreeGenerators(deps: WorktreeDependenciesDeps): WorktreeGenerators {
  return {
    async regenerate({ batch, project, path, dirs, migrations, signal }) {
      const logPath = join(
        deps.dataDir,
        'logs',
        'generate',
        `batch-${batch.id}-${String(deps.clock.now().getTime())}.log`,
      );
      const env = deps.sessionEnv(project);
      const checkouts = [...new Set([...deps.checkouts(), path])];
      const declared = declaredIn(dirs);
      const ownDirs = dirs.filter((dir) => !declared.includes(dir));
      const failed = (tail: string): Regeneration => {
        mkdirSync(dirname(logPath), { recursive: true });
        writeFileSync(logPath, `${tail}\n`);
        return { kind: 'failed', exitCode: 127, timedOut: false, tail, logPath };
      };
      // A project's own command can be gone since the merge was settled: it can't be run.
      if (declared.length > 0 && project.regenerateCommand === null)
        return failed(
          `The project no longer has a regenerate command, so ${declared.join(', ')} could not be rebuilt.`,
        );
      // pnpm is resolved only for 10db's own directories: another project may not use it at all.
      let pnpm = '';
      if (ownDirs.length > 0) {
        const pin = (await deps.pnpmPin?.(project, '.')) ?? null;
        const found = await deps.resolvePnpm(env, checkouts, pin);
        if (found === null)
          return failed(
            "No trustworthy pnpm was found on the login shell's PATH: it must be a program outside the project's checkouts, not a script and not a version manager's shim.",
          );
        pnpm = found;
      }
      // The project's command is the builder's own shell text, so beside 10db's it runs as a group:
      // an `||` or `;` in it can't change whether 10db's generators must have passed first.
      const own = ownDirs.length > 0 ? generateCommand(pnpm, ownDirs, migrations) : null;
      const theirs = declared.length > 0 ? project.regenerateCommand : null;
      const command =
        own !== null && theirs !== null ? `${own} && (\n${theirs}\n)` : (own ?? theirs ?? '');
      const result = await deps.gate.run({
        project: {
          repoPath: path,
          sandboxLoopback: project.sandboxLoopback,
          // A generator is the project's own command (a migration made in the compose stack, say).
          sandboxDocker: project.sandboxDocker,
        },
        command,
        copyId: deps.copyIdOf(batch.id),
        logPath,
        timeoutMs: deps.timeoutMs,
        env,
        rules: deps.rules(project),
        checkouts,
        signal,
      });
      if (result.aborted) return { kind: 'aborted' };
      if (result.exitCode !== 0 || result.timedOut)
        return {
          kind: 'failed',
          exitCode: result.exitCode,
          timedOut: result.timedOut,
          tail: result.tail,
          logPath: result.logPath,
        };
      return { kind: 'done', logPath: result.logPath };
    },
  };
}
