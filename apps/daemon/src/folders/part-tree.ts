import { areaLabel, AreaRole, isWithin, type AreaDef, type ProjectPart } from '@10db/contracts';
import { MANIFESTS } from './manifests';

// The parts of a project a record can be tagged with, read from its tracked files alone: its apps and packages,
// the modules and pages inside them, and the few files that stand for something of their own, such as the theme.

/** Folders whose name says nothing about the work, so their own folders stand in their place. */
const PASSED: ReadonlySet<string> = new Set(['src', 'source', 'lib', 'app', 'apps', 'packages']);

/** Folders that list things of one sort, so each folder in them is a part of its own. */
const LISTS: ReadonlySet<string> = new Set([
  'components',
  'features',
  'modules',
  'pages',
  'routes',
  'screens',
  'services',
  'views',
]);

/** Folders that hold no code anyone writes a rule about. */
const LEFT_OUT: ReadonlySet<string> = new Set([
  '__fixtures__',
  '__mocks__',
  '__pycache__',
  '__snapshots__',
  'assets',
  'build',
  'dist',
  'drizzle',
  'fixtures',
  'fonts',
  'generated',
  'images',
  'migrations',
  'node_modules',
  'public',
  'static',
  'third_party',
  'vendor',
]);

/** A file with one of these names, whatever its extension, is a part of its own. */
const NAMED_FILES: ReadonlySet<string> = new Set(['schema', 'theme', 'tokens']);

/** Folder words that read badly as they are spelled. */
const SPELLED: Readonly<Record<string, string>> = {
  ai: 'AI',
  api: 'API',
  cdk: 'CDK',
  ci: 'CI',
  cli: 'CLI',
  db: 'Database',
  docs: 'Docs',
  e2e: 'E2E',
  github: 'GitHub',
  infra: 'Infrastructure',
  mcp: 'MCP',
  qa: 'QA',
  sdk: 'SDK',
  sql: 'SQL',
  ui: 'UI',
  views: 'Pages',
};

/** How deep the tree goes below a unit, and the most children one part lists. */
const MAX_DEPTH = 3;
const MAX_CHILDREN = 150;

interface Folder {
  readonly path: string;
  readonly folders: Map<string, Folder>;
  readonly files: string[];
}

function folderTree(files: readonly string[]): Folder {
  const root: Folder = { path: '', folders: new Map(), files: [] };
  for (const file of files) {
    const names = file.split('/');
    const base = names.pop();
    if (base === undefined) continue;
    let at: Folder | null = root;
    for (const name of names) {
      if (/^[.@_]/.test(name) || LEFT_OUT.has(name)) {
        at = null;
        break;
      }
      let next: Folder | undefined = at.folders.get(name);
      if (next === undefined) {
        next = {
          path: at.path === '' ? name : `${at.path}/${name}`,
          folders: new Map<string, Folder>(),
          files: [],
        };
        at.folders.set(name, next);
      }
      at = next;
    }
    at?.files.push(base);
  }
  return root;
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const isUnit = (folder: Folder): boolean => folder.files.some((f) => MANIFESTS.has(f));

/** A word such as "constructor" must not read what `Object` itself holds. */
const spelled = (word: string): string | undefined =>
  Object.hasOwn(SPELLED, word) ? SPELLED[word] : undefined;

/** "leader-work" is "Leader Work", "db" is "Database", "theme.ts" is "Theme". */
function wordsOf(path: string): string {
  return nameOf(path)
    .replace(/\.[^.]+$|[()[\]]/g, '')
    .split(/[-_.\s]+|(?<=[a-z])(?=[A-Z])/)
    .filter((w) => w !== '')
    .map((w) => spelled(w.toLowerCase()) ?? `${w.charAt(0).toUpperCase()}${w.slice(1)}`)
    .join(' ');
}

/** A route group, as a file router spells it: `(product)`. */
const isRouteGroup = (name: string): boolean => /^\(.*\)$/.test(name);

/**
 * Whether a folder only leads somewhere, so the folders in it stand in its place: a name that says
 * nothing, a route's parameter, the one route group of an app, a wrapper around packages, or a lone
 * folder with no file beside it. Several route groups are the sides of an app, so each is a part.
 */
function isPassed(folder: Folder, beside: readonly Folder[]): boolean {
  if (isUnit(folder)) return false;
  const name = nameOf(folder.path);
  const inner = [...folder.folders.values()];
  if (isRouteGroup(name)) return beside.filter((f) => isRouteGroup(nameOf(f.path))).length === 1;
  return (
    PASSED.has(name) ||
    /^\[.*\]$/.test(name) ||
    inner.some(isUnit) ||
    (!LISTS.has(name) && folder.files.length === 0 && inner.length === 1)
  );
}

/**
 * The parts of a project, each with its parent, in the order a tree lists them. `areas` name the pages the
 * builder has labelled; `commits` are the files of the latest commits, newest first, and each part carries
 * the indexes of those that touched it. `named` are paths a record already names: one the tree would leave
 * out is added under the nearest part that holds it, by its own name as below the parts, so no tag is out of sight.
 */
export function partTree(
  files: readonly string[],
  commits: readonly (readonly string[])[],
  areas: readonly AreaDef[],
  named: readonly string[] = [],
): ProjectPart[] {
  const labels = new Map(
    areas.flatMap((a): [string, string][] => {
      const folder = a.globs[0]?.replace(/\/\*\*$/, '');
      return a.role === AreaRole.Page && folder !== undefined && !folder.includes('*')
        ? [[folder, areaLabel(a.name, areas)]]
        : [];
    }),
  );
  const added = new Set<string>();
  const plain = (path: string): string =>
    labels.get(path) ?? (added.has(path) ? nameOf(path) : wordsOf(path));
  const parts: { path: string; parent: string | null; file: boolean }[] = [];

  const visit = (folder: Folder, parent: string | null, depth: number): void => {
    const listed: (Folder | string)[] = [];
    const take = (child: Folder, beside: readonly Folder[]): void => {
      if (isPassed(child, beside)) takeInside(child);
      else listed.push(child);
    };
    const takeInside = (of: Folder): void => {
      const below = [...of.folders.values()];
      for (const child of below) take(child, below);
      takeFiles(of);
    };
    const takeFiles = (of: Folder): void => {
      for (const file of of.files)
        if (NAMED_FILES.has(file.replace(/\..+$/, '')) && !/\.(test|spec|stories)\./.test(file))
          listed.push(of.path === '' ? file : `${of.path}/${file}`);
    };
    takeInside(folder);
    const byName = listed.toSorted((a, b) => {
      const [x, y] = [a, b].map((c) => (typeof c === 'string' ? c : c.path));
      return plain(x ?? '').localeCompare(plain(y ?? '')) || (x ?? '').localeCompare(y ?? '');
    });
    // One part alone in another says no more than the one that holds it.
    if (byName.length === 1 && depth > 0) return;
    for (const child of byName.slice(0, MAX_CHILDREN)) {
      const path = typeof child === 'string' ? child : child.path;
      parts.push({ path, parent, file: typeof child === 'string' });
      if (typeof child === 'string') continue;
      const goesOn =
        isUnit(child) || LISTS.has(nameOf(path)) || isRouteGroup(nameOf(path)) || depth === 0;
      if (goesOn && depth < MAX_DEPTH) visit(child, path, depth + 1);
    }
  };
  visit(folderTree(files), null, 0);
  // Broadest first, so one named path can hold another.
  for (const path of [...new Set(named)].toSorted((a, b) => a.length - b.length)) {
    if (parts.some((p) => p.path === path) || !files.some((f) => isWithin(f, path))) continue;
    const holders = parts.filter((p) => isWithin(path, p.path));
    const nearest = holders.toSorted((a, b) => b.path.length - a.path.length)[0];
    added.add(path);
    parts.push({ path, parent: nearest?.path ?? null, file: files.includes(path) });
  }

  // Two parts beside each other can have one name (a page's folder and the module behind it): both then
  // say the folder they are in.
  const uses = new Map<string, number>();
  const useKey = (p: { path: string; parent: string | null }): string =>
    `${p.parent ?? ''}\n${plain(p.path)}`;
  for (const p of parts) uses.set(useKey(p), (uses.get(useKey(p)) ?? 0) + 1);
  const holder = (path: string): string =>
    wordsOf(path.slice(0, Math.max(0, path.lastIndexOf('/'))));

  const known = new Set(parts.map((p) => p.path));
  const touched = new Map<string, number[]>();
  commits.forEach((changed, index) => {
    const hit = new Set<string>();
    for (const file of changed)
      for (let at = file; at !== ''; at = at.includes('/') ? at.slice(0, at.lastIndexOf('/')) : '')
        if (known.has(at)) hit.add(at);
    for (const path of hit) touched.set(path, [...(touched.get(path) ?? []), index]);
  });
  return parts.map((p) => ({
    ...p,
    name: (uses.get(useKey(p)) ?? 0) > 1 ? `${plain(p.path)} (${holder(p.path)})` : plain(p.path),
    changes: touched.get(p.path) ?? [],
  }));
}
