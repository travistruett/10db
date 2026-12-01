import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CodexFeatureName, type CodexFeatureDto, type CodexFeaturesDto } from '@10db/contracts';
import { LANE_FEATURES } from './codex-home';
import type { AdapterSource } from './pinned-adapter';

/** How long `codex features list` may take. It reads a file, but a loaded Mac can still make it slow. */
const FEATURES_LIST_MS = 20_000;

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
    return [{ name: name.data, stage, enabled: match?.[3] === 'true' }];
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
 * config, so each state is Codex's own default and no account's files are read.
 */
export async function readCodexFeatures(
  codexPath: string,
  scratch: string,
  path: string | undefined,
): Promise<CodexFeaturesDto> {
  const home = join(scratch, 'home');
  await mkdir(home, { recursive: true, mode: 0o700 });
  const listed = await listCodexFeatures(
    codexPath,
    { CODEX_HOME: scratch, HOME: home, ...(path === undefined ? {} : { PATH: path }) },
    home,
  );
  return listed === null
    ? { features: [], problem: "Codex didn't list its features. Reload to try again." }
    : codexFeaturesDto(listed);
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
