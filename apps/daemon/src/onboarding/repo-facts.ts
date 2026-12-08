import { posix } from 'node:path';
import {
  AreaRole,
  parseProjectFile,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  unusableProjectFile,
  type AppCommandSettings,
  type ProjectDto,
  type ProjectFileSnapshot,
} from '@10db/contracts';
import { z } from 'zod';
import { packageManagerOf } from '../folders';
import type { Git } from '../git';
import { Framework, inferServeCommand, readServePackages } from '../preview';
import { composeFact, composeNameIn, projectNamesIn } from './compose-facts';
import {
  includedMakefiles,
  makeRecipe,
  makeTargetOf,
  makeTargets,
  makeVariants,
  scriptsRun,
  withoutMakeComments,
} from './make-facts';
import { startGuard, type StartGuard } from './start-guard';

// Notice's reads: the repository at one commit, from the object store only. Nothing is run and no working
// tree is opened, so a lane's edit or an unfinished checkout never changes what 10db noticed.

export interface RepoFacts {
  readonly sha: string;
  readonly packageManager: string | null;
  readonly web: readonly {
    readonly dir: string;
    readonly framework: string;
    readonly serve: string | null;
    /** The serve command itself passes `$PORT`. */
    readonly portVariable: boolean;
  }[];
  readonly compose: readonly {
    readonly file: string;
    readonly name: string | null;
    readonly services: readonly { readonly name: string; readonly ports: readonly number[] }[];
    /** Volumes that outlive a copy: `external: true` or a fixed `name:`. */
    readonly sharedVolumes: readonly string[];
  }[];
  readonly makeTargets: readonly string[];
  /** A Makefile variable that adds services to a target: `make up EXTRAS=1`. */
  readonly makeVariants: readonly {
    readonly target: string;
    readonly variable: string;
    readonly adds: readonly string[];
  }[];
  /**
   * The text a start command runs: its make target's recipe and prerequisites' recipes, included makefiles,
   * a package script, and one level of script file a recipe runs, all at `sha`.
   */
  readonly startRecipe: (command: string) => string;
  /** Whether the start gives a copy its own compose project, judged on what Notice read (fails closed). */
  readonly startGuard: (command: string) => StartGuard;
  /** Every compose stack name Notice found: a file's `name:`, `COMPOSE_PROJECT_NAME` in the Makefile or an env file. */
  readonly composeNames: readonly string[];
  /** The paths Notice read that a change to re-proves the setup: makefiles, compose files, env files, scripts. */
  readonly readFiles: readonly string[];
  readonly scripts: Readonly<Record<string, string>>;
  readonly envExample: readonly string[];
  readonly procfile: readonly { readonly name: string; readonly command: string }[];
  readonly devcontainer: {
    readonly forwardPorts: readonly number[];
    readonly postCreate: string | null;
  } | null;
  readonly readmeRuns: readonly string[];
  readonly file: ProjectFileSnapshot | null;
  readonly settings: AppCommandSettings;
  readonly pages: { readonly count: number; readonly labels: readonly string[] };
}

export interface RepoFactsDeps {
  readonly git: Pick<Git, 'fileAt' | 'filesAt'>;
}

const TEXT_BYTES = 256 * 1024;
const SCRIPT_BYTES = 128 * 1024;
const MAX_COMPOSE_FILES = 16;
const MAX_COMPOSE_DEPTH = 4;
const COMPOSE_FILE = /(?:^|\/)(?:docker-)?compose[\w.-]*\.ya?ml$/;
const ENV_FILES = ['.env', '.env.example'] as const;
const MAX_SCRIPT_FILES = 12;
const MAX_LINES = 40;
const MAX_LINE = 200;
/** The names GNU make looks for when no `-f` is given, in the order it tries them. */
const MAKEFILES = ['GNUmakefile', 'makefile', 'Makefile'] as const;
const LOCKFILES = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'package-lock.json'];
const FENCE_OPEN = /^\s*```(?:sh|bash|shell|zsh|console)\b/;

const RootPackage = z.looseObject({
  scripts: z.record(z.string(), z.string()).optional(),
  packageManager: z.string().optional(),
});
const Devcontainer = z.looseObject({
  forwardPorts: z.array(z.unknown()).optional(),
  postCreateCommand: z
    .union([
      z.string(),
      z.array(z.string()),
      z.record(z.string(), z.union([z.string(), z.array(z.string())])),
    ])
    .optional(),
});

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** A devcontainer file may carry comments; its strings are never read for `//`, so only whole-line ones go. */
function withoutJsonComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n');
}

function snapshotOf(found: Awaited<ReturnType<Git['fileAt']>>): ProjectFileSnapshot | null {
  switch (found.kind) {
    case 'missing':
      return null;
    case 'file':
      return parseProjectFile(found.text);
    case 'not_regular':
      return unusableProjectFile('It is a link or a folder, not a file.');
    case 'too_large':
      return unusableProjectFile(`It is larger than ${String(PROJECT_FILE_MAX_BYTES / 1024)} KB.`);
  }
}

function commandText(
  value: string | readonly string[] | Readonly<Record<string, string | readonly string[]>>,
): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.join(' ');
  return Object.values(value)
    .map((v) => (typeof v === 'string' ? v : v.join(' ')))
    .join(' && ');
}

function readmeRuns(text: string): string[] {
  const lines: string[] = [];
  let inside = false;
  // One pass over the lines: a fence opens at a shell tag and closes at the next fence.
  for (const raw of text.split('\n')) {
    if (!inside) {
      inside = FENCE_OPEN.test(raw);
      continue;
    }
    if (raw.trimStart().startsWith('```')) {
      inside = false;
      continue;
    }
    const line = raw.replace(/^\s*\$\s+/, '').trim();
    if (line !== '' && !line.startsWith('#')) lines.push(line.slice(0, MAX_LINE));
    if (lines.length >= MAX_LINES) break;
  }
  return lines;
}

/** The facts of `project`'s repository at `sha`; throws only for an abort or a git failure. */
export async function readRepoFacts(
  deps: RepoFactsDeps,
  project: ProjectDto,
  sha: string,
  signal: AbortSignal,
): Promise<RepoFacts> {
  const repo = project.repoPath;
  const files = (await deps.git.filesAt(repo, sha)).filter(
    (p) => !p.split('/').includes('node_modules'),
  );
  const fileSet = new Set(files);
  const text = async (path: string, max = TEXT_BYTES): Promise<string | null> => {
    signal.throwIfAborted();
    const found = await deps.git.fileAt(repo, sha, path, max);
    return found.kind === 'file' ? found.text : null;
  };

  const rootLockfiles = LOCKFILES.filter((name) => fileSet.has(name));
  const packageText = fileSet.has('package.json') ? await text('package.json') : null;
  const rootPackage = RootPackage.safeParse(packageText === null ? null : jsonOf(packageText));
  const scripts = rootPackage.success ? (rootPackage.data.scripts ?? {}) : {};
  const packageManager = rootPackage.success
    ? packageManagerOf(rootPackage.data.packageManager, rootLockfiles)
    : null;

  const makefileName = MAKEFILES.find((name) => fileSet.has(name));
  const root = makefileName === undefined ? null : await text(makefileName);
  const included: string[] = [];
  for (const path of includedMakefiles(root ?? '').slice(0, 5)) {
    const normal = posix.normalize(path);
    if (fileSet.has(normal)) included.push((await text(normal)) ?? '');
  }
  const makefileRaw = [root ?? '', ...included].join('\n');
  const makefile = withoutMakeComments(makefileRaw);

  const composes: { file: string; fact: NonNullable<ReturnType<typeof composeFact>> }[] = [];
  const composeNames: string[] = [];
  const composeFound = files
    .filter(
      (p) =>
        COMPOSE_FILE.test(p) &&
        p.split('/').length <= MAX_COMPOSE_DEPTH &&
        !p
          .split('/')
          .slice(0, -1)
          .some((part) => part.startsWith('.')),
    )
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
    .slice(0, MAX_COMPOSE_FILES);
  for (const file of composeFound) {
    signal.throwIfAborted();
    const found = await deps.git.fileAt(repo, sha, file, TEXT_BYTES);
    if (found.kind !== 'file') {
      // A compose file Notice cannot read may name a stack: it counts as one, so a start is never trusted past it.
      composeNames.push(`(${file})`);
      continue;
    }
    const fact = composeFact(found.text);
    if (fact !== null) composes.push({ file, fact });
    // The raw text answers when the schema read lost the name, and the schema read when the raw text did.
    const name = composeNameIn(found.text) ?? fact?.name ?? null;
    if (name !== null) composeNames.push(name);
    else if (fact === null) composeNames.push(`(${file})`);
    // A file below the root with no name is named for its folder, in the builder's folder and in a copy alike.
    else if (posix.dirname(file) !== '.')
      // Compose names a project for its folder: lowercased, with anything outside [a-z0-9_-] dropped.
      composeNames.push(
        posix
          .basename(posix.dirname(file))
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, ''),
      );
  }
  const envFiles: string[] = [];
  for (const file of ENV_FILES.filter((f) => fileSet.has(f))) {
    envFiles.push(file);
    // A value that is a variable names no stack Notice can read; the guard judges that where it is set.
    const names = projectNamesIn((await text(file)) ?? '').filter((n) => !n.includes('$'));
    composeNames.push(...names);
  }

  const web = (await readServePackages(deps.git, repo, sha)).flatMap((pkg) => {
    const serve = inferServeCommand(pkg, project.previewCommand);
    return serve === null || serve.framework === Framework.Other
      ? []
      : [
          {
            dir: pkg.dir,
            framework: serve.framework,
            serve: serve.command,
            portVariable: serve.namesPort,
          },
        ];
  });

  // The script files a start may run: those the Makefile or a package script names, read once.
  const mentioned = scriptsRun(`${makefile}\n${Object.values(scripts).join('\n')}`, fileSet).slice(
    0,
    MAX_SCRIPT_FILES,
  );
  const scriptTexts = new Map<string, string>();
  for (const path of mentioned) {
    const body = await text(path, SCRIPT_BYTES);
    // A script too large to read stays out, so the guard counts it unread.
    if (body !== null) scriptTexts.set(path, body);
  }

  const startRecipe = (command: string): string => {
    const target = makeTargetOf(command);
    const script = /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/.exec(command.trim())?.[1];
    const base =
      target !== null
        ? makeRecipe(makefile, target)
        : script === undefined
          ? ''
          : (scripts[script] ?? '');
    const own = `${command}\n${base}`;
    const ran = scriptsRun(own, fileSet).map((path) => scriptTexts.get(path) ?? '');
    return [own, ...ran].join('\n');
  };

  const guard = (command: string): StartGuard =>
    startGuard({ makefile: makefileRaw, scripts, files: fileSet, scriptTexts, command });

  const profileServices = (profile: string): string[] =>
    [
      ...new Set(
        composes.flatMap((c) =>
          c.fact.services.filter((s) => s.profiles.includes(profile)).map((s) => s.name),
        ),
      ),
    ].sort();
  const makeVariantFacts = makeVariants(makefile).map((v) => {
    const adds = profileServices(v.profile);
    return { target: v.target, variable: v.variable, adds: adds.length > 0 ? adds : [v.profile] };
  });

  const envText = fileSet.has('.env.example') ? await text('.env.example') : null;
  const procfileText = fileSet.has('Procfile') ? await text('Procfile') : null;
  const devcontainerPath = ['.devcontainer/devcontainer.json', '.devcontainer.json'].find((p) =>
    fileSet.has(p),
  );
  const devcontainerText = devcontainerPath === undefined ? null : await text(devcontainerPath);
  const devcontainer = Devcontainer.safeParse(
    devcontainerText === null ? null : jsonOf(withoutJsonComments(devcontainerText)),
  );
  const readme = files.find((p) => /^readme(?:\.md)?$/i.test(p));
  const readmeText = readme === undefined ? null : await text(readme);
  const fileText = fileSet.has(PROJECT_FILE_NAME)
    ? await deps.git.fileAt(repo, sha, PROJECT_FILE_NAME, PROJECT_FILE_MAX_BYTES)
    : ({ kind: 'missing' } as const);
  signal.throwIfAborted();

  const pageAreas = project.areas.filter((a) => a.role === AreaRole.Page);
  return {
    sha,
    packageManager,
    web,
    compose: composes.map((c) => ({
      file: c.file,
      name: c.fact.name,
      services: c.fact.services.map((s) => ({ name: s.name, ports: s.ports })),
      sharedVolumes: c.fact.sharedVolumes,
    })),
    makeTargets: makeTargets(makefile),
    makeVariants: makeVariantFacts,
    startRecipe,
    startGuard: guard,
    composeNames: [...new Set(composeNames)],
    readFiles: [
      ...(makefileName === undefined ? [] : [makefileName]),
      ...includedMakefiles(root ?? '')
        .filter((p) => fileSet.has(posix.normalize(p)))
        .slice(0, 5),
      ...composeFound,
      ...envFiles,
      ...scriptTexts.keys(),
    ],
    scripts,
    envExample: [
      ...new Set(
        (envText ?? '')
          .split('\n')
          .flatMap((line) => /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=/.exec(line)?.[1] ?? []),
      ),
    ].slice(0, 100),
    procfile: (procfileText ?? '').split('\n').flatMap((line) => {
      const m = /^([\w-]+):\s*(.+)$/.exec(line.trim());
      return m === null ? [] : [{ name: m[1] ?? '', command: m[2] ?? '' }];
    }),
    devcontainer: devcontainer.success
      ? {
          forwardPorts: (devcontainer.data.forwardPorts ?? []).flatMap((p) =>
            typeof p === 'number' ? p : [],
          ),
          postCreate:
            devcontainer.data.postCreateCommand === undefined
              ? null
              : commandText(devcontainer.data.postCreateCommand),
        }
      : null,
    readmeRuns: readmeText === null ? [] : readmeRuns(readmeText),
    file: snapshotOf(fileText),
    settings: project.repoFile?.settings ?? {
      appStartCommand: project.appStartCommand,
      devLoginCommand: project.devLoginCommand,
      copyTeardownCommand: project.copyTeardownCommand,
      copiesRunApp: project.copiesRunApp,
    },
    pages: { count: pageAreas.length, labels: pageAreas.map((a) => a.label ?? a.name) },
  };
}
