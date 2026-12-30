import type { ProjectId } from '@10db/contracts';
import { parse } from 'smol-toml';
import { z } from 'zod';
import type { Clock } from '../clock';
import type { Git } from '../git';

const MAX_DEPENDENCIES = 110;
const MAX_DOC_NAMES = 60;
const MAX_NAME_LENGTH = 40;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const FRESH_MS = 10 * 60_000;
/** How long a question waits for a project's first read. */
const FIRST_WAIT_MS = 1_000;

/** Words a package name is made of that no one needs spelled for them. */
const GENERAL = new Set([
  'api',
  'cli',
  'core',
  'description',
  'edition',
  'license',
  'name',
  'publish',
  'react',
  'types',
  'version',
]);

/** A capital inside a word, or capitals that start one: `TypeScript`, `macOS`, `PRs`. */
const CAPITAL_INSIDE = /\b[A-Za-z][A-Za-z0-9]*[a-z][A-Z][A-Za-z0-9]*\b|\b[A-Z]{2,}[a-z]+\w*\b/g;

const Table = z.record(z.string(), z.unknown()).optional().catch(undefined);
const PackageJson = z.object({ dependencies: Table, devDependencies: Table });
const CargoTables = {
  dependencies: Table,
  'dev-dependencies': Table,
  'build-dependencies': Table,
};
const CargoToml = z.object({
  ...CargoTables,
  workspace: z.object({ dependencies: Table }).optional().catch(undefined),
  target: z.record(z.string(), z.object(CargoTables)).optional().catch(undefined),
});

/** The dependencies a manifest names; none when it can't be read. */
function dependenciesOf(path: string, text: string): string[] {
  try {
    if (path.endsWith('package.json')) {
      const manifest = PackageJson.parse(JSON.parse(text));
      return Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    }
    const manifest = CargoToml.parse(parse(text));
    return [manifest, ...Object.values(manifest.target ?? {})]
      .flatMap((t) => [t.dependencies, t['dev-dependencies'], t['build-dependencies']])
      .concat(manifest.workspace?.dependencies)
      .flatMap((table) => Object.keys(table ?? {}));
  } catch {
    return [];
  }
}

/** The most frequent first, ties in the order met. */
function commonest(words: readonly string[], most: number): string[] {
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts]
    .sort(([, a], [, b]) => b - a)
    .slice(0, most)
    .map(([word]) => word);
}

const isManifest = (path: string): boolean =>
  /(?:^|\/)(?:package\.json|Cargo\.toml)$/.test(path) && !path.includes('node_modules/');

export type RepoReader = Pick<Git, 'survey' | 'surveyTexts'>;

/** The names a repository's committed manifests and top documents hold; null when git won't read it. */
async function read(git: RepoReader, repoPath: string): Promise<string[] | null> {
  const survey = await git.survey(repoPath, 0);
  if ('refused' in survey) return null;
  const tracked = new Set(survey.files);
  const manifests = survey.files.filter(isManifest);
  const instructions = tracked.has('AGENTS.md') ? 'AGENTS.md' : 'CLAUDE.md';
  const docs = ['README.md', instructions].filter((path) => tracked.has(path));
  const { texts, refused } = await git.surveyTexts(repoPath, [...manifests, ...docs], {
    maxBytes: MAX_FILE_BYTES,
    maxTotalBytes: MAX_TOTAL_BYTES,
  });
  if (refused !== null) return null;
  const dependencies = manifests
    .flatMap((path) => dependenciesOf(path, texts.get(path) ?? ''))
    // A scoped name is said as its scope and its name.
    .flatMap((name) => name.replace(/^@/, '').split('/'))
    .filter((name) => !GENERAL.has(name));
  const written = docs.flatMap((path) => texts.get(path)?.match(CAPITAL_INSIDE) ?? []);
  return [
    ...commonest(dependencies, MAX_DEPENDENCIES),
    ...commonest(written, MAX_DOC_NAMES),
  ].filter((name) => name.length <= MAX_NAME_LENGTH);
}

interface Kept {
  readonly repoPath: string;
  readonly at: number;
  readonly names: string[];
}

/**
 * The names in a project's repository. Only a project with none kept waits for its read, and not for long:
 * kept names answer at once, and old ones are read again behind the answer. A read that fails keeps what
 * there was.
 */
export function createRepoNames(deps: {
  readonly git: RepoReader;
  readonly clock: Pick<Clock, 'now' | 'setTimeout'>;
}): (projectId: ProjectId, repoPath: string) => Promise<string[]> {
  const kept = new Map<ProjectId, Kept>();
  const reading = new Map<ProjectId, Promise<string[]>>();

  /** The project's one read in progress, started when there is none. */
  const refresh = (projectId: ProjectId, repoPath: string): Promise<string[]> => {
    const running = reading.get(projectId);
    if (running !== undefined) return running;
    const started = read(deps.git, repoPath)
      .then((names) => {
        if (names !== null)
          kept.set(projectId, { repoPath, at: deps.clock.now().getTime(), names });
        return names ?? [];
      })
      // Fewer names is all a failed read costs.
      .catch(() => [])
      .finally(() => reading.delete(projectId));
    reading.set(projectId, started);
    return started;
  };

  return async (projectId, repoPath) => {
    const held = kept.get(projectId);
    if (held?.repoPath === repoPath) {
      if (deps.clock.now().getTime() - held.at >= FRESH_MS) void refresh(projectId, repoPath);
      return held.names;
    }
    const first = refresh(projectId, repoPath);
    return new Promise((resolve) => {
      const timer = deps.clock.setTimeout(() => {
        resolve([]);
      }, FIRST_WAIT_MS);
      void first.then((names) => {
        timer.cancel();
        resolve(names);
      });
    });
  };
}
