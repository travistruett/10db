/**
 * Which third-party dependencies ship with 10db, read from the two lockfiles and nothing else.
 * scripts/notices.mjs lists them in THIRD-PARTY-NOTICES.txt and fails when that file is stale; it
 * has to run where there is no Rust toolchain.
 */
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { parseAllDocuments } from 'yaml';
import { z } from 'zod';

/**
 * The workspace packages the desktop app is built from. Their devDependencies are not shipped, and
 * apps/router and apps/site are deployed on their own.
 */
const SHIPPED = [
  'apps/daemon',
  'apps/desktop',
  'packages/agent-skill',
  'packages/contracts',
  'packages/db',
  'packages/harness',
];

/** The only platform a release is built for (scripts/release/build-macos.sh). */
const TARGET = { os: 'darwin', cpu: 'arm64' } as const;

/** A dependency set read from a lockfile: sorted `name@version` ids and a digest of them. */
export interface DependencySet {
  ids: string[];
  digest: string;
}

const Versions = z.record(z.string(), z.string());
const ImporterDependencies = z.record(z.string(), z.object({ version: z.string() }));

const Lockfile = z.object({
  ignoredOptionalDependencies: z.array(z.string()).default([]),
  importers: z.record(
    z.string(),
    z.object({
      dependencies: ImporterDependencies.optional(),
      optionalDependencies: ImporterDependencies.optional(),
    }),
  ),
  packages: z.record(
    z.string(),
    z.object({ os: z.array(z.string()).optional(), cpu: z.array(z.string()).optional() }),
  ),
  snapshots: z.record(
    z.string(),
    z.object({ dependencies: Versions.optional(), optionalDependencies: Versions.optional() }),
  ),
});
type Lockfile = z.infer<typeof Lockfile>;

function dependencySet(ids: Iterable<string>): DependencySet {
  const sorted = [...new Set(ids)].sort();
  return { ids: sorted, digest: createHash('sha256').update(sorted.join('\n')).digest('hex') };
}

/** pnpm writes a document for its own tools before the one for the workspace. */
function workspaceDocument(text: string): Lockfile {
  for (const document of parseAllDocuments(text)) {
    const parsed = Lockfile.safeParse(document.toJS());
    if (parsed.success && parsed.data.importers['apps/daemon']) return parsed.data;
  }
  throw new Error('pnpm-lock.yaml has no readable document with an apps/daemon importer');
}

/** Whether a package's `os` or `cpu` list, with its `!name` exclusions, lets it install here. */
function allows(list: string[] | undefined, value: string): boolean {
  if (!list) return true;
  if (list.includes(`!${value}`)) return false;
  const named = list.filter((entry) => !entry.startsWith('!'));
  return named.length === 0 || named.includes(value) || named.includes('any');
}

export function npmDependencies(text: string): DependencySet {
  const lock = workspaceDocument(text);
  const ignored = new Set(lock.ignoredOptionalDependencies);
  const importers = new Set(SHIPPED);
  const visited = new Set<string>();
  const ids = new Set<string>();
  const queue: [name: string, version: string][] = [];

  const follow = (from: string, name: string, version: string): void => {
    if (version.startsWith('link:')) importers.add(posix.join(from, version.slice('link:'.length)));
    else queue.push([name, version]);
  };
  // A set visits what is added to it while it is being walked.
  for (const path of importers) {
    const importer = lock.importers[path];
    if (!importer) throw new Error(`pnpm-lock.yaml has no importer ${path}`);
    const wanted = { ...importer.dependencies, ...importer.optionalDependencies };
    for (const [name, { version }] of Object.entries(wanted)) follow(path, name, version);
  }

  for (let next = queue.pop(); next; next = queue.pop()) {
    const [name, version] = next;
    if (ignored.has(name)) continue;
    // An aliased dependency's version is already the real package's `name@version`.
    const key = [`${name}@${version}`, version].find((candidate) => candidate in lock.snapshots);
    const snapshot = key === undefined ? undefined : lock.snapshots[key];
    if (key === undefined || !snapshot) {
      throw new Error(`pnpm-lock.yaml has no snapshot for ${name}@${version}`);
    }
    if (visited.has(key)) continue;
    visited.add(key);
    const id = key.replace(/\(.*$/, '');
    const { os, cpu } = lock.packages[id] ?? {};
    if (!allows(os, TARGET.os) || !allows(cpu, TARGET.cpu)) continue;
    ids.add(id);
    const wanted = { ...snapshot.dependencies, ...snapshot.optionalDependencies };
    for (const [child, childVersion] of Object.entries(wanted)) follow('.', child, childVersion);
  }
  return dependencySet(ids);
}

/** Crates with a `source` come from outside the workspace; 10db's own crate has none. */
export function cargoDependencies(text: string): DependencySet {
  const ids: string[] = [];
  for (const block of text.split(/^\[\[package\]\]$/m).slice(1)) {
    if (!/^source = /m.test(block)) continue;
    const name = /^name = "([^"]+)"$/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"$/m.exec(block)?.[1];
    if (!name || !version) throw new Error('Cargo.lock has a package with no name or version');
    ids.push(`${name}@${version}`);
  }
  return dependencySet(ids);
}
