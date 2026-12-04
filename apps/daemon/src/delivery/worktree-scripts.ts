import { lstatSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { readRepoConfigFileIn } from '../sessions';

/** The largest config file read; a bigger one counts as absent. */
const MAX_CONFIG_BYTES = 256 * 1024;

/** An npm package name, which is also safe to join into a path. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

/** The scripts npm runs when a package is installed. */
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'] as const;

/**
 * The regular file at `relative` under `root`, read as YAML (JSON is YAML too), or undefined when it is
 * absent, a link or behind one, too big or unreadable. Opened by `openInRoot`, so a folder a lane swaps
 * for a link at the open is refused.
 */
function readData(root: string, relativePath: string): unknown {
  try {
    const text = readRepoConfigFileIn(root, relativePath, MAX_CONFIG_BYTES);
    return text === null ? undefined : (parse(text) as unknown);
  } catch {
    return undefined;
  }
}

/**
 * The data in `file`, a path the project names, when it stays inside `root`: not above it, not
 * through a linked directory, and not itself a link (`openInRoot` refuses each). Undefined
 * otherwise, or when `readData` can't.
 */
function readInside(root: string, file: string): unknown {
  return readData(root, relative(root, resolve(root, file)));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `name` from `name`, `name@1.2.3` or `@scope/name@1.2.3`. */
function nameOf(entry: string): string {
  const at = entry.indexOf('@', 1);
  return at === -1 ? entry : entry.slice(0, at);
}

/** Which packages the project lets run their install scripts. */
export interface BuildPolicy {
  /** `dangerouslyAllowAllBuilds`: every package may build, except those in `denied`. */
  readonly all: boolean;
  /** The packages allowed by name. */
  readonly allowed: readonly string[];
  /** The packages never built: `allowBuilds` set to false, `ignoredBuiltDependencies`, `neverBuiltDependencies`. */
  readonly denied: readonly string[];
}

/** The string entries of `list`, by package name, when it is an array. */
function namesIn(list: unknown, into: Set<string>): void {
  if (Array.isArray(list))
    for (const name of list) if (typeof name === 'string') into.add(nameOf(name));
}

const valid = (names: Set<string>): string[] =>
  [...names].filter((name) => PACKAGE_NAME.test(name)).sort();

/**
 * Which packages the project lets run their install scripts: `allowBuilds` entries set to true
 * (pnpm-workspace.yaml), the older `onlyBuiltDependencies` lists, and `dangerouslyAllowAllBuilds`
 * (pnpm-workspace.yaml and package.json's `pnpm` field), less the ones it never builds. An
 * `onlyBuiltDependenciesFile` is read like the other config files, only when its path stays inside
 * `root` and reaches no link. Under `legacy` (pnpm 9 and earlier) only package.json's `pnpm` field
 * is read. Read as data from the copy's own files, which hold the base's content at the cut;
 * nothing in them runs.
 */
export function buildPolicy(root: string, legacy = false): BuildPolicy {
  const allowed = new Set<string>();
  const denied = new Set<string>();
  let all = false;
  // Whether the project limits builds with a list, even an empty one or one this can't read.
  let limited = false;
  // Whether a neverBuiltDependencies list has entries (valid or not): pnpm 9 reads it first.
  let neverListed = false;
  const manifest = readData(root, 'package.json');
  const sources: Record<string, unknown>[] = [];
  // pnpm 9 and earlier read only `packages` and catalogs from pnpm-workspace.yaml; build settings
  // there came with pnpm 10, so under legacy they are read from package.json's `pnpm` field only.
  // (Unverified against pnpm 9's source: no pnpm 9 was available to check.)
  const workspace = legacy ? undefined : readData(root, 'pnpm-workspace.yaml');
  if (isRecord(workspace)) {
    sources.push(workspace);
    const allow = workspace['allowBuilds'];
    if (isRecord(allow))
      for (const [name, value] of Object.entries(allow))
        if (value === true) allowed.add(nameOf(name));
        else if (value === false) denied.add(nameOf(name));
  }
  if (isRecord(manifest) && isRecord(manifest['pnpm'])) sources.push(manifest['pnpm']);
  for (const source of sources) {
    if (!legacy && source['dangerouslyAllowAllBuilds'] === true) all = true;
    namesIn(source['onlyBuiltDependencies'], allowed);
    const file = source['onlyBuiltDependenciesFile'];
    if (typeof file === 'string') namesIn(readInside(root, file), allowed);
    if (Array.isArray(source['onlyBuiltDependencies']) || typeof file === 'string') limited = true;
    // pnpm 10.1 added ignoredBuiltDependencies; pnpm 9 and earlier don't read it.
    if (!legacy) namesIn(source['ignoredBuiltDependencies'], denied);
    namesIn(source['neverBuiltDependencies'], denied);
    const never = source['neverBuiltDependencies'];
    if (Array.isArray(never) && never.length > 0) neverListed = true;
  }
  // pnpm 9 and earlier build every package unless an onlyBuiltDependencies list (or a file of
  // them) limits them: an empty or unreadable list builds nothing. A non-empty
  // neverBuiltDependencies list is checked first, though: pnpm then builds everything it doesn't
  // name and ignores onlyBuiltDependencies and onlyBuiltDependenciesFile.
  if (legacy && (!limited || neverListed)) all = true;
  return { all, allowed: valid(allowed), denied: valid(denied) };
}

/** The most `.modules.yaml` is read from: it lists every hoisted dependency, so it can be large. */
const MAX_MODULES_BYTES = 8 * 1024 * 1024;

/**
 * The major version of the pnpm that made `<root>/node_modules`, which pnpm records in
 * `.modules.yaml` as `packageManager: pnpm@9.15.0`; undefined when the file or the line is missing.
 */
export function installedPnpmMajor(root: string): number | undefined {
  try {
    const text = readRepoConfigFileIn(
      root,
      join('node_modules', '.modules.yaml'),
      MAX_MODULES_BYTES,
    );
    if (text === null) return undefined;
    const found = /^packageManager:\s*['"]?pnpm@(\d+)\./m.exec(text);
    return found?.[1] === undefined ? undefined : Number(found[1]);
  } catch {
    return undefined;
  }
}

/** The package a pnpm virtual store entry holds: `@scope/name` from `@scope+name@1.2.3_peer`. */
function storeEntryName(entry: string): string | undefined {
  const at = entry.indexOf('@', 1);
  if (at === -1) return undefined;
  const name = entry.slice(0, at).replace('+', '/');
  return PACKAGE_NAME.test(name) ? name : undefined;
}

/** What a package that still needs its build is run as: the names of the programs it installs. */
interface Unbuilt {
  readonly bins: readonly string[];
}

/** The names of the programs `manifest` installs; a package that lists one as a string names it after itself. */
function binsOf(manifest: unknown, name: string): string[] {
  if (!isRecord(manifest)) return [];
  const bin = manifest['bin'];
  if (typeof bin === 'string') return [name.slice(name.lastIndexOf('/') + 1)];
  return isRecord(bin) ? Object.keys(bin) : [];
}

/**
 * Whether the package at `entry` of the virtual store holds a program for this machine that came as
 * its own package (esbuild's `@esbuild/darwin-arm64`, workerd's `@cloudflare/workerd-darwin-arm64`):
 * it lists optional dependencies and pnpm, which installs only those that fit the machine, linked at
 * least one beside it. Such a package's install script only checks the program, so it works unbuilt.
 */
function shipsItsProgram(root: string, entry: string, manifest: unknown): boolean {
  if (!isRecord(manifest) || !isRecord(manifest['optionalDependencies'])) return false;
  return Object.keys(manifest['optionalDependencies']).some((optional) => {
    if (!PACKAGE_NAME.test(optional)) return false;
    try {
      lstatSync(join(root, entry, 'node_modules', optional));
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * What the package installed at `entry` of the virtual store, a path below the copy at `root`, lacks
 * when it has something pnpm would build (an install script or a binding.gyp) that its own platform
 * package doesn't make unnecessary; undefined when it lacks nothing. Its manifest is opened under
 * the copy's root, since a lane can swap any folder of the virtual store for a link.
 */
function unbuiltAt(root: string, entry: string, name: string): Unbuilt | undefined {
  const dir = join(entry, 'node_modules', name);
  const manifest = readData(root, join(dir, 'package.json'));
  let needs = false;
  if (isRecord(manifest) && isRecord(manifest['scripts'])) {
    const scripts = manifest['scripts'];
    needs = INSTALL_SCRIPTS.some((script) => typeof scripts[script] === 'string');
  }
  if (!needs) {
    try {
      needs = lstatSync(join(root, dir, 'binding.gyp')).isFile();
    } catch {
      needs = false;
    }
  }
  if (!needs || shipsItsProgram(root, entry, manifest)) return undefined;
  return { bins: binsOf(manifest, name) };
}

/**
 * The names of the scripts in the project's own package.json that run one of `words` (a package's
 * name or one of its programs) as a word of their command. Read as data, like the build policy.
 */
function scriptsRunning(root: string, words: readonly string[]): string[] {
  const manifest = readData(root, 'package.json');
  if (words.length === 0 || !isRecord(manifest) || !isRecord(manifest['scripts'])) return [];
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const uses = new RegExp(`(?:^|[\\s&|;"'/])(?:${escaped.join('|')})(?=$|[\\s&|;"'])`);
  return Object.entries(manifest['scripts'])
    .filter(([, command]) => typeof command === 'string' && uses.test(command))
    .map(([script]) => script);
}

export interface UnbuiltPackages {
  /** The packages, by name. */
  readonly names: string[];
  /** The scripts of the project's package.json that run one of them, by name. */
  readonly scripts: string[];
}

/**
 * The packages the project allows to build (`allowBuilds`) that a `--ignore-scripts` install left
 * unbuilt and unusable in the pnpm virtual store at `<root>/node_modules/.pnpm`, by name. A package
 * the project allows but that has no install script is not named: there is nothing it lacks. Nor is
 * one that came with its program as a platform package, whose install script only checks it
 * (`shipsItsProgram`). When the project allows every build, every package in the store with
 * something to build is named, less the ones it never builds. Under pnpm 9 and earlier (the version
 * that made the copy's `node_modules`) a project with no onlyBuiltDependencies list allows every
 * build, so the same holds there.
 */
export function unbuiltAllowedPackages(root: string): UnbuiltPackages {
  const major = installedPnpmMajor(root);
  const legacy = major !== undefined && major < 10;
  const policy = buildPolicy(root, legacy);
  const unbuilt = (names: string[], bins: string[] = []): UnbuiltPackages => ({
    names,
    scripts: scriptsRunning(root, [...names, ...bins]),
  });
  if (!policy.all && policy.allowed.length === 0) return unbuilt([]);
  const store = join('node_modules', '.pnpm');
  let entries: string[];
  try {
    entries = readdirSync(join(root, store));
  } catch {
    return unbuilt([]);
  }
  const candidates = policy.all
    ? valid(new Set(entries.flatMap((entry) => storeEntryName(entry) ?? [])))
    : policy.allowed;
  const names: string[] = [];
  const bins: string[] = [];
  for (const name of candidates.filter((candidate) => !policy.denied.includes(candidate))) {
    const prefix = `${name.replace('/', '+')}@`;
    for (const entry of entries) {
      const lacking = entry.startsWith(prefix)
        ? unbuiltAt(root, join(store, entry), name)
        : undefined;
      if (lacking === undefined) continue;
      names.push(name);
      bins.push(...lacking.bins);
      break;
    }
  }
  return unbuilt(names, bins);
}
