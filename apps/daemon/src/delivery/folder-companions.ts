import { extname, posix } from 'node:path';
import { readRepoBytesIn } from '../sessions';

// The uncommitted files in the builder's folder that go with the files a landing lists: the ones that
// import a listed file, or that a listed file imports, followed through other uncommitted files. Clearing
// a listed file without them leaves the folder half reset.

/** The most uncommitted files that go with the listed ones before Save and Clear clears none of them. */
export const MAX_COMPANIONS = 20;

/** The most uncommitted files whose text is read, and the largest one that is. */
const MAX_FILES_READ = 500;
const MAX_FILE_BYTES = 256 * 1024;

const SCRIPT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
]);
const PYTHON_EXTENSION = '.py';

/** The extension a script import may leave off, or write as the compiled file's. */
const COMPILED_EXTENSION = /\.(?:[cm]?js|jsx)$/;

/** An uncommitted file that goes with a listed one, and the file it was reached from. */
export interface Companion {
  readonly path: string;
  readonly with: string;
}

function isSource(path: string): boolean {
  const ext = extname(path);
  return ext === PYTHON_EXTENSION || SCRIPT_EXTENSIONS.has(ext);
}

/** The ways an import can name `path`: the path, without its extension, and its folder for an index file. */
function namesOf(path: string): string[] {
  const bare = path.slice(0, path.length - extname(path).length);
  const names = [path, bare];
  const base = posix.basename(bare);
  if ((base === 'index' || base === '__init__') && posix.dirname(bare) !== '.')
    names.push(posix.dirname(bare));
  return names;
}

const SCRIPT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"\n]+)['"]/g;
const PYTHON_FROM = /^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(\([^)]*\)|.+)/gm;
const PYTHON_IMPORT = /^[ \t]*import[ \t]+(.+)$/gm;

function scriptSpecifiers(text: string): string[] {
  return [...text.matchAll(SCRIPT_SPECIFIER)].map((m) => m[1] ?? '');
}

/** Each way a Python file names a module: its leading dots, and the dotted name after them. */
function pythonModules(text: string): { dots: number; module: string }[] {
  const found: { dots: number; module: string }[] = [];
  // Comments go first: one inside a parenthesized import may hold a bracket.
  const code = text.replace(/#.*$/gm, '');
  for (const m of code.matchAll(PYTHON_FROM)) {
    const dots = (m[1] ?? '').length;
    const module = m[2] ?? '';
    found.push({ dots, module });
    // A name imported from a package may be one of its modules.
    for (const name of (m[3] ?? '').split(/[^\w]+/)) {
      if (name !== '' && name !== 'as' && name !== 'import')
        found.push({ dots, module: module === '' ? name : `${module}.${name}` });
    }
  }
  for (const m of code.matchAll(PYTHON_IMPORT)) {
    for (const part of (m[1] ?? '').split(',')) {
      const module = (part.trim().split(/\s+/)[0] ?? '').replace(/[^\w.]/g, '');
      if (module !== '') found.push({ dots: 0, module });
    }
  }
  return found;
}

/**
 * The paths in `pool` that `file`, with this `text`, imports. A relative specifier resolves against the
 * importer's folder; `@/x` and `~/x` and a Python dotted module match by the end of a path; any other
 * bare name is a library, not a file here. Only imports are read, so any other way two files go together
 * is not seen.
 */
export function importedPaths(file: string, text: string, pool: ReadonlySet<string>): string[] {
  const python = extname(file) === PYTHON_EXTENSION;
  /** Names an import may use for each candidate: a Python file imports only Python files. */
  const candidates = [...pool]
    .filter((p) => p !== file && (extname(p) === PYTHON_EXTENSION) === python)
    .map((p) => ({ path: p, names: namesOf(p) }));
  const hits = new Set<string>();
  const exact = (name: string): void => {
    for (const c of candidates) if (c.names.includes(name)) hits.add(c.path);
  };
  const ending = (name: string): void => {
    for (const c of candidates)
      if (c.names.some((n) => n === name || n.endsWith(`/${name}`))) hits.add(c.path);
  };
  if (python) {
    for (const { dots, module } of pythonModules(text)) {
      const rest = module.replaceAll('.', '/');
      if (dots === 0) {
        if (rest !== '') ending(rest);
        continue;
      }
      let dir = posix.dirname(file);
      for (let up = 1; up < dots; up += 1) dir = posix.dirname(dir);
      if (rest !== '') exact(posix.join(dir, rest));
      else if (dir !== '.') exact(dir);
    }
  } else {
    for (const spec of scriptSpecifiers(text)) {
      if (spec.startsWith('.')) {
        const base = posix.normalize(posix.join(posix.dirname(file), spec));
        exact(base);
        exact(base.replace(COMPILED_EXTENSION, ''));
      } else if (spec.startsWith('@/') || spec.startsWith('~/')) {
        const rest = spec.slice(2);
        ending(rest);
        ending(rest.replace(COMPILED_EXTENSION, ''));
      }
    }
  }
  return [...hits].sort();
}

/**
 * The text of a regular source file within the size cap, or null: never a link or behind one (`openInRoot`
 * refuses either at the open), and never logged.
 */
async function readSource(folder: string, path: string): Promise<string | null> {
  try {
    return (await readRepoBytesIn(folder, path, MAX_FILE_BYTES))?.bytes.toString('utf8') ?? null;
  } catch {
    return null;
  }
}

/**
 * The files in `changed` that go with the `listed` ones, each with the file it was reached from, sorted by
 * path. Two files go together when one imports the other; the search follows those links through other
 * changed files, so a file that only goes with a companion is a companion too. A deleted file, a link, a
 * file over 256 KB and a file past the 500th are not read, so they link nothing. Only a source file is a
 * companion: a changed file of another kind is only ever named by the landing's own list.
 */
export async function findCompanions(input: {
  readonly folder: string;
  readonly changed: readonly string[];
  readonly listed: readonly string[];
}): Promise<Companion[]> {
  const pool = new Set(input.changed.filter((p) => !p.endsWith('/')));
  const neighbours = new Map<string, Set<string>>();
  const link = (a: string, b: string): void => {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const set = neighbours.get(from) ?? new Set<string>();
      set.add(to);
      neighbours.set(from, set);
    }
  };
  const readable = [...pool].filter(isSource).sort().slice(0, MAX_FILES_READ);
  for (const path of readable) {
    const text = await readSource(input.folder, path);
    if (text === null) continue;
    for (const imported of importedPaths(path, text, pool)) link(path, imported);
  }
  const listed = new Set(input.listed);
  const seen = new Set(input.listed.filter((p) => pool.has(p)));
  const queue = [...seen].sort();
  const found: Companion[] = [];
  for (const from of queue) {
    for (const next of [...(neighbours.get(from) ?? [])].sort()) {
      if (seen.has(next) || listed.has(next)) continue;
      seen.add(next);
      queue.push(next);
      if (isSource(next)) found.push({ path: next, with: from });
    }
  }
  return found.sort((a, b) => a.path.localeCompare(b.path));
}
