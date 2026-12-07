import { basename } from 'node:path';
import {
  Provider,
  ReleaseLevel,
  ReleaseSource,
  type TopicRecommendation,
  type TopicRelease,
} from '@10db/contracts';
import { parse as parseToml } from 'smol-toml';
import { z } from 'zod';
import { readRepoBytesIn } from '../sessions';
import { readTrackedFiles } from '../shape';
import { RECOMMEND_TABLE, type RecommendEntry } from './recommend-table';

// New Topic's recommended release watches: the frameworks a project really uses, read from its tracked manifests
// (package.json, pyproject.toml, requirements*.txt) and matched against a fixed table. No agent and no lookup, so it
// is free; a dependency the table does not know is not recommended.

/** The most recommendations one project gets. */
export const RECOMMEND_LIMIT = 5;
const MANIFEST_LIMIT = 40;
const MANIFEST_BYTES = 1_000_000;

interface Use {
  readonly name: string;
  /** What the manifest says, only when it is a plain version or range; never arbitrary manifest text. */
  readonly version: string | null;
  readonly exact: boolean;
  readonly dev: boolean;
  readonly path: string;
}

const PLAIN_SPEC = /^([\^~<>=!]{0,3})\s*(\d[\w.+-]{0,38})$/;

function specOf(raw: string): Pick<Use, 'version' | 'exact'> {
  const match = PLAIN_SPEC.exec(raw.trim());
  if (match === null) return { version: null, exact: false };
  const [, operator = '', version = ''] = match;
  const exact = operator === '' || operator === '==' || operator === '===';
  return { version: exact ? version : `${operator}${version}`, exact };
}

const StringMap = z.record(z.string(), z.string());
const PackageJson = z.looseObject({
  dependencies: StringMap.optional(),
  devDependencies: StringMap.optional(),
});

function fromPackageJson(path: string, text: string): Use[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  const parsed = PackageJson.safeParse(json);
  if (!parsed.success) return [];
  const uses = (map: Record<string, string> | undefined, dev: boolean) =>
    Object.entries(map ?? {}).map(([name, spec]) => ({ name, ...specOf(spec), dev, path }));
  return [...uses(parsed.data.dependencies, false), ...uses(parsed.data.devDependencies, true)];
}

const REQUIREMENT =
  /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(?:(===?|~=|>=|<=|!=|>|<)\s*([^\s,;]+))?/;

/** The package a requirement line (PEP 508) names, with a version only when it is plain. */
function fromRequirement(line: string, dev: boolean, path: string): Use | null {
  const match = REQUIREMENT.exec(line.trim());
  if (match === null) return null;
  const [, name = '', operator = '', version = ''] = match;
  const spec = operator === '' ? { version: null, exact: false } : specOf(`${operator}${version}`);
  return { name: normalizePython(name), ...spec, dev, path };
}

const normalizePython = (name: string): string => name.toLowerCase().replace(/[_.]+/g, '-');

function fromRequirements(path: string, text: string): Use[] {
  const dev = /dev|test|lint/i.test(basename(path));
  return text
    .split('\n')
    .map((line) => line.replace(/\s#.*$/, '').trim())
    .filter((line) => line !== '' && !line.startsWith('#') && !line.startsWith('-'))
    .flatMap((line) => fromRequirement(line, dev, path) ?? []);
}

const Requirements = z.array(z.string());
// A Poetry table's entries are read one by one, so one in a shape not understood costs only itself.
const PoetryTable = z.record(z.string(), z.unknown());
const PoetryVersioned = z.looseObject({ version: z.string().optional() });
const PoetrySpec = z.union([z.string(), PoetryVersioned, z.array(PoetryVersioned)]);
const Pyproject = z.looseObject({
  project: z
    .looseObject({
      dependencies: Requirements.optional(),
      'optional-dependencies': z.record(z.string(), Requirements).optional(),
    })
    .optional(),
  'dependency-groups': z.record(z.string(), z.array(z.unknown())).optional(),
  tool: z
    .looseObject({
      poetry: z
        .looseObject({
          dependencies: PoetryTable.optional(),
          'dev-dependencies': PoetryTable.optional(),
          group: z
            .record(z.string(), z.looseObject({ dependencies: PoetryTable.optional() }))
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

function fromPyproject(path: string, text: string): Use[] {
  let toml: unknown;
  try {
    toml = parseToml(text);
  } catch {
    return [];
  }
  const parsed = Pyproject.safeParse(toml);
  if (!parsed.success) return [];
  const { project, tool } = parsed.data;
  const lines = (list: readonly unknown[] | undefined, dev: boolean) =>
    (list ?? []).flatMap((line) =>
      typeof line === 'string' ? (fromRequirement(line, dev, path) ?? []) : [],
    );
  const poetry = (table: z.infer<typeof PoetryTable> | undefined, dev: boolean): Use[] =>
    Object.entries(table ?? {})
      .filter(([name]) => name !== 'python')
      .flatMap(([name, value]): Use[] => {
        const spec = PoetrySpec.safeParse(value);
        if (!spec.success) return [];
        const first = Array.isArray(spec.data) ? spec.data[0] : spec.data;
        const text = typeof first === 'string' ? first : (first?.version ?? '');
        return [{ name: normalizePython(name), ...specOf(text), dev, path }];
      });
  return [
    ...lines(project?.dependencies, false),
    ...Object.values(project?.['optional-dependencies'] ?? {}).flatMap((list) => lines(list, true)),
    ...Object.values(parsed.data['dependency-groups'] ?? {}).flatMap((list) => lines(list, true)),
    ...poetry(tool?.poetry?.dependencies, false),
    ...poetry(tool?.poetry?.['dev-dependencies'], true),
    ...Object.values(tool?.poetry?.group ?? {}).flatMap((group) =>
      poetry(group.dependencies, true),
    ),
  ];
}

/** What a manifest's text says the project depends on; a manifest that does not parse says nothing. */
export function usesOf(path: string, text: string): Use[] {
  const name = basename(path);
  if (name === 'package.json') return fromPackageJson(path, text);
  if (name === 'pyproject.toml') return fromPyproject(path, text);
  return fromRequirements(path, text);
}

const isManifest = (file: string): boolean => {
  if (file.split('/').includes('node_modules')) return false;
  const name = basename(file);
  return (
    name === 'package.json' || name === 'pyproject.toml' || /^requirements[\w.-]*\.txt$/.test(name)
  );
};

const AGENT_RELEASES = {
  [Provider.Claude]: { displayName: 'Claude Code', repository: 'anthropics/claude-code' },
  [Provider.Codex]: { displayName: 'Codex', repository: 'openai/codex' },
} as const satisfies Readonly<
  Record<Provider, { readonly displayName: string; readonly repository: string }>
>;

export interface RecommendInput {
  readonly project: string;
  /** The manifests, as `{ path, text }` with paths relative to the checkout. */
  readonly manifests: readonly { readonly path: string; readonly text: string }[];
  /** The agent the project's account runs; its own releases are one more recommendation. */
  readonly agent: Provider | null;
  /** What a saved topic already watches. */
  readonly watched: readonly Pick<TopicRelease, 'source' | 'name'>[];
}

const WHY_MAX = 300;

/** A path cut from the front to fit, keeping the file name and as much of the tail as there is room for. */
const elide = (path: string, room: number): string =>
  path.length <= room ? path : `…${path.slice(path.length - Math.max(room - 1, 1))}`;

/** What the project uses and where, never longer than the contract's limit however deep the manifest is. */
const whyOf = (project: string, use: Use): string => {
  const verb = use.version !== null && use.exact ? 'pins' : 'uses';
  const dependency = use.version === null ? use.name : `${use.name} ${use.version}`;
  const lead = `${project.slice(0, 80)} ${verb} ${dependency} (`;
  return `${lead}${elide(use.path, WHY_MAX - lead.length - 1)})`;
};

/** The recommendations: runtime dependencies before dev ones, then the table's order, at most five. */
export function recommend(input: RecommendInput): TopicRecommendation[] {
  const isWatched = (source: ReleaseSource, name: string): boolean =>
    input.watched.some((w) => w.source === source && w.name.toLowerCase() === name.toLowerCase());
  const agent = input.agent === null ? null : AGENT_RELEASES[input.agent];
  const agentOpen = agent !== null && !isWatched(ReleaseSource.Github, agent.repository);

  const best = new Map<RecommendEntry, Use>();
  for (const manifest of input.manifests) {
    for (const use of usesOf(manifest.path, manifest.text)) {
      // A package.json names npm packages and every other manifest names Python ones, so a name is matched in its own
      // ecosystem only.
      const js = basename(manifest.path) === 'package.json';
      const entry = RECOMMEND_TABLE.find(
        (candidate) =>
          (candidate.source === ReleaseSource.Npm) === js && candidate.packages.includes(use.name),
      );
      if (entry === undefined) continue;
      const kept = best.get(entry);
      if (kept === undefined || (kept.dev && !use.dev)) best.set(entry, use);
    }
  }
  const ranked = [...best.entries()]
    .filter(([entry]) => !isWatched(entry.source, entry.watch))
    .sort(
      ([a, useA], [b, useB]) =>
        Number(useA.dev) - Number(useB.dev) ||
        RECOMMEND_TABLE.indexOf(a) - RECOMMEND_TABLE.indexOf(b),
    )
    .slice(0, agentOpen ? RECOMMEND_LIMIT - 1 : RECOMMEND_LIMIT)
    .map(([entry, use]): TopicRecommendation => ({
      release: { source: entry.source, name: entry.watch, level: ReleaseLevel.Minor },
      displayName: entry.displayName,
      why: whyOf(input.project, use),
      version: use.exact ? use.version : null,
    }));
  if (agentOpen)
    ranked.push({
      release: { source: ReleaseSource.Github, name: agent.repository, level: ReleaseLevel.Minor },
      displayName: agent.displayName,
      why: `${input.project} runs on ${agent.displayName}`,
      version: null,
    });
  return ranked;
}

/**
 * Reads a tracked manifest; a link or a file behind one (refused at the open), a file that is not a plain
 * file, or an oversized one is skipped.
 */
async function readManifest(repoPath: string, path: string): Promise<string | null> {
  try {
    return (await readRepoBytesIn(repoPath, path, MANIFEST_BYTES))?.bytes.toString('utf8') ?? null;
  } catch {
    return null;
  }
}

/** The tracked manifests of a checkout (shallowest first, at most 40), read as text. */
export async function readManifests(
  repoPath: string,
  listFiles: (repoPath: string) => Promise<readonly string[]> = readTrackedFiles,
): Promise<RecommendInput['manifests']> {
  const paths = (await listFiles(repoPath))
    .filter(isManifest)
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
    .slice(0, MANIFEST_LIMIT);
  const read = await Promise.all(
    paths.map(async (path) => ({ path, text: await readManifest(repoPath, path) })),
  );
  return read.flatMap(({ path, text }) => (text === null ? [] : [{ path, text }]));
}
