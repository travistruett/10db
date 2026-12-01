import { posix } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

// A repository whose compose file builds or mounts the web package runs that package in a container
// with its backing services: serving it on its own would answer pages with nothing behind them, so a
// pass's copy goes to its setup instead of a served try (spec §5.1, a stack is seen).

const COMPOSE_FILE = /(^|\/)(docker-)?compose([.-][A-Za-z0-9._-]+)?\.ya?ml$/;
const MAX_COMPOSE_FILES = 10;

/** The compose files among a commit's paths, outside any `node_modules`, shallowest first. */
export function composeFilesOf(paths: readonly string[]): string[] {
  return paths
    .filter((p) => COMPOSE_FILE.test(p) && !p.split('/').includes('node_modules'))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
    .slice(0, MAX_COMPOSE_FILES);
}

const Service = z.looseObject({
  build: z.union([z.string(), z.looseObject({ context: z.string().optional() })]).optional(),
  volumes: z
    .array(z.union([z.string(), z.looseObject({ source: z.string().optional() })]))
    .optional(),
});
const Compose = z.looseObject({ services: z.record(z.string(), Service).optional() });

/** The host paths a service builds from or mounts, as written. */
function hostPathsOf(service: z.infer<typeof Service>): string[] {
  const paths: string[] = [];
  const { build } = service;
  if (typeof build === 'string') paths.push(build);
  else if (build?.context !== undefined) paths.push(build.context);
  for (const volume of service.volumes ?? []) {
    const source = typeof volume === 'string' ? volume.split(':')[0] : volume.source;
    if (source !== undefined) paths.push(source);
  }
  return paths;
}

/**
 * Whether a repository-relative `path` is the web package's folder, a folder above it or one inside it.
 * The repository root above a package in a folder holds a whole repository's backend as often as the
 * web package, so it counts only for a web package at the root.
 */
function holds(path: string, webDir: string): boolean {
  if (path === webDir) return true;
  return (
    (path !== '' && webDir.startsWith(`${path}/`)) ||
    (webDir !== '' && path.startsWith(`${webDir}/`))
  );
}

/**
 * Whether any service of the compose files builds from, or mounts, a folder holding the web package at
 * `webDir` (repository-relative, '' for the root). A path that isn't relative (a named volume, an
 * absolute path, a variable) names no folder of the repository. A file that doesn't parse counts as absent.
 */
export function composeHoldsWeb(
  files: readonly { readonly path: string; readonly text: string }[],
  webDir: string,
): boolean {
  for (const file of files) {
    let parsed: z.infer<typeof Compose>;
    try {
      const result = Compose.safeParse(parse(file.text));
      if (!result.success) continue;
      parsed = result.data;
    } catch {
      continue;
    }
    const dir = posix.dirname(file.path);
    for (const service of Object.values(parsed.services ?? {}))
      for (const host of hostPathsOf(service)) {
        if (!host.startsWith('.')) continue;
        const rel = posix.normalize(posix.join(dir === '.' ? '' : dir, host));
        if (rel.startsWith('..')) continue;
        if (holds(rel === '.' ? '' : rel, webDir)) return true;
      }
  }
  return false;
}
