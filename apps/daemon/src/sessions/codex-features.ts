import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CodexFeatureName, type CodexFeatureDto, type CodexFeaturesDto } from '@10db/contracts';
import { z } from 'zod';
import { CODEX_INITIALIZE } from './codex-account-read';
import { createCodexRpc, spawnAppServer, type CodexSpawn } from './codex-app-server';
import { LANE_FEATURES } from './codex-home';
import { InitializeResponse } from './codex-protocol';
import type { AdapterSource } from './pinned-adapter';

/** How long `codex features list` may take. It reads a file, but a loaded Mac can still make it slow. */
const FEATURES_LIST_MS = 20_000;

/** How long the app-server may take to describe the features; a slow answer leaves them undescribed. */
const DESCRIPTIONS_MS = 15_000;

/** The most pages of descriptions read, at 100 a page; Codex lists a few hundred features. */
const DESCRIPTION_PAGES = 20;

/**
 * The features every lane runs with 10db's value of, whatever the builder switched: the ones the account
 * home sets (tools that run where the guard can't see them, the network proxy), the hooks the guard is
 * one of, and the two that let a model ask for wider permissions than its lane has.
 */
export const TENDB_CODEX_FEATURES: Readonly<Record<string, boolean>> = {
  ...LANE_FEATURES,
  hooks: true,
  request_permissions_tool: false,
  exec_permission_approvals: false,
};

/** One feature as Codex lists it, before 10db's own value is added. */
export type ListedCodexFeature = Omit<CodexFeatureDto, 'tendb'>;

/** A line is a name, a stage that may hold a space (`under development`), and `true` or `false`, in columns. */
const FEATURE_LINE = /^(\S+)\s{2,}(\S.*?)\s{2,}(true|false)$/;

/** The features in what `codex features list` printed; a line of any other shape (a warning) is skipped. */
export function parseCodexFeatures(output: string): ListedCodexFeature[] {
  return output.split('\n').flatMap((line) => {
    const match = FEATURE_LINE.exec(line.trim());
    const name = CodexFeatureName.safeParse(match?.[1]);
    const stage = match?.[2];
    if (!name.success || stage === undefined) return [];
    return [
      { name: name.data, stage, enabled: match?.[3] === 'true', title: null, description: null },
    ];
  });
}

/**
 * Runs `codex features list` with exactly `env`, in `cwd` (a folder with no project config of its own, so
 * Codex reads none). Null when it could not run, exited with an error or listed nothing.
 */
export function listCodexFeatures(
  codexPath: string,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<ListedCodexFeature[] | null> {
  return new Promise((resolve) => {
    execFile(
      codexPath,
      ['features', 'list'],
      { env: { ...env }, cwd, timeout: FEATURES_LIST_MS, maxBuffer: 1_000_000 },
      (error, stdout) => {
        const features = error === null ? parseCodexFeatures(stdout) : [];
        resolve(features.length === 0 ? null : features);
      },
    );
  });
}

/** One page of the app-server's `experimentalFeature/list`: only the fields Settings shows. */
const FeatureListPage = z.looseObject({
  data: z.array(
    z.looseObject({
      name: z.string(),
      displayName: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
    }),
  ),
  nextCursor: z.string().nullable().optional(),
});

/** A feature's own title and description as Codex's app-server words them. */
export interface CodexFeatureWords {
  readonly title: string | null;
  readonly description: string | null;
}

/** Null for a blank string: Codex words only the features it means people to switch. */
function wordsOrNull(text: string | null | undefined): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * Asks `codex app-server` for each feature's title and description, which `codex features list` doesn't
 * print. Best effort: an empty map when it can't start, doesn't answer within `timeoutMs` or answers in a
 * shape that isn't understood. The child is always ended.
 */
export async function readCodexFeatureWords(
  codexPath: string,
  env: Readonly<Record<string, string>>,
  spawn: CodexSpawn = spawnAppServer,
  timeoutMs: number = DESCRIPTIONS_MS,
): Promise<ReadonlyMap<string, CodexFeatureWords>> {
  const rpc = createCodexRpc(spawn(codexPath, env), { warn: () => undefined });
  const words = new Map<string, CodexFeatureWords>();
  const readAll = async (): Promise<void> => {
    await rpc.call('initialize', CODEX_INITIALIZE, InitializeResponse);
    rpc.notify('initialized');
    let cursor: string | null = null;
    for (let page = 0; page < DESCRIPTION_PAGES; page += 1) {
      const answer: z.infer<typeof FeatureListPage> = await rpc.call(
        'experimentalFeature/list',
        { limit: 100, cursor },
        FeatureListPage,
      );
      for (const feature of answer.data)
        words.set(feature.name, {
          title: wordsOrNull(feature.displayName),
          description: wordsOrNull(feature.description),
        });
      cursor = answer.nextCursor ?? null;
      if (cursor === null) return;
    }
  };
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([readAll(), deadline]);
  } catch {
    // A failed read leaves the features undescribed, as they were before the app-server was asked.
  } finally {
    clearTimeout(timer);
    rpc.close();
  }
  return words;
}

/** What Settings shows of a list: each feature with 10db's own value where it sets one. */
export function codexFeaturesDto(listed: readonly ListedCodexFeature[]): CodexFeaturesDto {
  return {
    features: listed.map((feature) => ({
      ...feature,
      tendb: TENDB_CODEX_FEATURES[feature.name] ?? null,
    })),
    problem: null,
  };
}

/**
 * Reads the features of the Codex at `codexPath` on a home of 10db's own under `scratch` that holds no
 * config, so each state is Codex's own default and no account's files are read. Titles and descriptions
 * come from the app-server; where it can't give them the features are listed without.
 */
export async function readCodexFeatures(
  codexPath: string,
  scratch: string,
  path: string | undefined,
  spawn: CodexSpawn = spawnAppServer,
): Promise<CodexFeaturesDto> {
  const home = join(scratch, 'home');
  await mkdir(home, { recursive: true, mode: 0o700 });
  const env = { CODEX_HOME: scratch, HOME: home, ...(path === undefined ? {} : { PATH: path }) };
  const [listed, words] = await Promise.all([
    listCodexFeatures(codexPath, env, home),
    readCodexFeatureWords(codexPath, env, spawn),
  ]);
  return listed === null
    ? { features: [], problem: "Codex didn't list its features. Reload to try again." }
    : codexFeaturesDto(
        listed.map((feature) => ({
          ...feature,
          title: words.get(feature.name)?.title ?? null,
          description: words.get(feature.name)?.description ?? null,
        })),
      );
}

/**
 * Settings' read of the pinned Codex's features: asked of `source` on each call, so a copy still being
 * fetched answers with its reason, and a list once read is kept for as long as the same copy runs.
 */
export function createCodexFeaturesReader(
  source: () => AdapterSource,
  scratch: string,
  path: string | undefined,
): () => Promise<CodexFeaturesDto> {
  let kept: { readonly path: string; readonly list: CodexFeaturesDto } | null = null;
  return async () => {
    const now = source();
    if (!now.ready) return { features: [], problem: now.message };
    if (kept?.path === now.path) return kept.list;
    const list = await readCodexFeatures(now.path, scratch, path);
    if (list.problem === null) kept = { path: now.path, list };
    return list;
  };
}

/**
 * The feature switches a lane's thread config carries: the builder's, under 10db's own, and only names the
 * installed Codex lists (`known`; null when its list could not be read, and every name is kept), since
 * Codex started with `--strict-config` may refuse a name it doesn't know.
 */
export function laneCodexFeatures(
  builder: Readonly<Record<string, boolean>>,
  known: ReadonlySet<string> | null,
): Record<string, boolean> {
  return Object.fromEntries(
    Object.entries({ ...builder, ...TENDB_CODEX_FEATURES }).filter(
      ([name]) => known === null || known.has(name),
    ),
  );
}
