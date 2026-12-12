import { join } from 'node:path';
import type { FolderAt, Git } from '../git';
import { checkConcreteHost } from '../permissions';
import {
  CONFIG_FORMATS,
  dependsOnNext,
  LOCK_FORMATS,
  namesNpmRegistry,
  NAMED_FORMATS,
  type FolderContext,
  type PackageFileFormat,
} from './package-file-formats';
import {
  MAX_FILE_BYTES,
  readRegularFile,
  realFileNames,
  realSubfolders,
} from './read-project-files';

/** A host a project file names as a place packages or toolchains come from, and the file that names it. */
export interface FoundHost {
  readonly host: string;
  /** The file's path from the project root, such as `Cargo.lock` or `apps/api/Cargo.lock`. */
  readonly file: string;
}

/**
 * What a reading finds: the hosts a project may be given at add time, and the hosts its scripts
 * download from (a Dockerfile's `curl`), which are shown to the builder and never allowed.
 */
export interface HostReading {
  readonly found: FoundHost[];
  readonly downloads: FoundHost[];
}

/** Folders are read this deep from the root: the root and three levels below it, as in `apps/desktop/src-tauri`. */
const MAX_DEPTH = 3;
const MAX_FOLDERS = 400;
const MAX_HOSTS = 40;
/** Files of a folder read by name pattern, and the size past which one is not a Dockerfile or a source. */
const MAX_NAMED_FILES = 200;
const MAX_NAMED_BYTES = 512 * 1024;
/** Folders that hold downloaded or built files, not the project's own package setup. */
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set([
  'node_modules',
  'target',
  'dist',
  'build',
  'out',
  'vendor',
  'venv',
  '__pycache__',
  'coverage',
  'Pods',
]);

function isSkipped(name: string): boolean {
  return SKIPPED_FOLDERS.has(name) || name.startsWith('.');
}

/** Where a reading takes a project's files from: a folder on disk, or the files of a commit. */
interface ProjectFiles {
  /** The text of a regular file (a path from the project root), or null when it is not one. */
  read(file: string): Promise<string | null>;
  /** The names of the real folders directly inside a folder (`''` for the root), sorted. */
  subfolders(folder: string): Promise<string[]>;
  /** The names of the regular files directly inside a folder (`''` for the root), sorted. */
  fileNames(folder: string): Promise<string[]>;
}

interface Named {
  readonly host: string;
  readonly file: string;
}

async function readFormats(
  files: ProjectFiles,
  folder: string,
  formats: readonly PackageFileFormat[],
  context: FolderContext,
): Promise<Named[]> {
  const found: Named[] = [];
  for (const format of formats) {
    const text = await files.read(join(folder, format.path));
    if (text === null) continue;
    const file = folder === '' ? format.path : `${folder}/${format.path}`;
    for (const host of format.hosts(text, context)) found.push({ host, file });
  }
  return found;
}

/** The hosts the folder's files found by name name, and those their scripts download from. */
async function readNamedFiles(
  files: ProjectFiles,
  folder: string,
  context: FolderContext,
): Promise<{ named: Named[]; downloads: Named[] }> {
  const named: Named[] = [];
  const downloads: Named[] = [];
  let read = 0;
  for (const name of await files.fileNames(folder)) {
    const formats = NAMED_FORMATS.filter((format) => format.matches(name));
    if (formats.length === 0) continue;
    if (read >= MAX_NAMED_FILES) break;
    read += 1;
    const text = await files.read(join(folder, name));
    if (text === null || text.length > MAX_NAMED_BYTES) continue;
    const file = folder === '' ? name : `${folder}/${name}`;
    for (const format of formats) {
      for (const host of format.hosts(text, context)) named.push({ host, file });
      for (const host of format.downloads(text)) downloads.push({ host, file });
    }
  }
  return { named, downloads };
}

/** True when the folder's `package.json` depends on `next`. */
async function namesNext(files: ProjectFiles, folder: string): Promise<boolean> {
  const text = await files.read(join(folder, 'package.json'));
  return text !== null && dependsOnNext(text);
}

/** True when the folder's own registry settings name a default registry. */
async function registryNamed(files: ProjectFiles, folder: string): Promise<boolean> {
  for (const name of ['.npmrc', '.yarnrc.yml']) {
    const text = await files.read(join(folder, name));
    if (text !== null && namesNpmRegistry(text)) return true;
  }
  return false;
}

async function readHosts(files: ProjectFiles): Promise<HostReading> {
  const hosts = new Map<string, string>();
  const downloads = new Map<string, string>();
  let folders = 0;
  // The root's settings hold for every folder, so they are read once, not once per folder.
  const rootNamed = await registryNamed(files, '');
  const rootNext = await namesNext(files, '');
  const queue: { readonly folder: string; readonly depth: number }[] = [{ folder: '', depth: 0 }];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (folders >= MAX_FOLDERS || hosts.size >= MAX_HOSTS) break;
    folders += 1;
    const context: FolderContext = {
      npmRegistryNamed:
        rootNamed || (next.folder !== '' && (await registryNamed(files, next.folder))),
      usesNext: rootNext || (next.folder !== '' && (await namesNext(files, next.folder))),
    };
    const byName = await readNamedFiles(files, next.folder, context);
    const named = [
      ...(await readFormats(files, next.folder, CONFIG_FORMATS, context)),
      ...(await readFormats(files, next.folder, LOCK_FORMATS, context)),
      ...byName.named,
    ];
    for (const { host, file } of byName.downloads) {
      const allowed = allowable(host);
      if (allowed !== null && !downloads.has(allowed)) downloads.set(allowed, file);
    }
    for (const { host, file } of named) {
      if (hosts.size >= MAX_HOSTS) break;
      const allowed = allowable(host);
      if (allowed !== null && !hosts.has(allowed)) hosts.set(allowed, file);
    }
    if (next.depth >= MAX_DEPTH) continue;
    for (const name of await files.subfolders(next.folder)) {
      if (isSkipped(name)) continue;
      queue.push({
        folder: next.folder === '' ? name : `${next.folder}/${name}`,
        depth: next.depth + 1,
      });
    }
  }
  const listed = (map: ReadonlyMap<string, string>): FoundHost[] =>
    [...map].map(([host, file]) => ({ host, file }));
  // A host the project's own settings name is allowed, so it is not shown again as a download.
  for (const host of hosts.keys()) downloads.delete(host);
  return { found: listed(hosts), downloads: listed(downloads) };
}

/**
 * The hosts a project's own package files name: lockfiles, package manager settings and toolchain
 * files, in the project root and its package folders. The files are only read as text (never
 * followed through a link, never run), and only the host of a URL is kept, so a token or password
 * in a URL is never returned. A host the project may not be given (this machine, an address that
 * isn't one, a whole top-level domain) is left out. Each host is reported with the first file that
 * names it, root first.
 */
export async function findRegistryHosts(root: string): Promise<FoundHost[]> {
  return (await readHostsOn(root)).found;
}

/** What `findRegistryHosts` finds, and the hosts the project's scripts download from. */
export function readHostsOn(root: string): Promise<HostReading> {
  return readHosts({
    read: (file) => readRegularFile(root, file),
    subfolders: (folder) => realSubfolders(root, folder),
    fileNames: (folder) => realFileNames(root, folder),
  });
}

/**
 * The hosts the package files committed at `rev` name, read as `findRegistryHosts` reads a folder but
 * from the object store through the daemon's git, so nothing in the checkout is read, followed or run:
 * a lane's uncommitted edits are not seen, and a link or a file over the size cap counts as absent.
 * A `rev` git can't resolve is an error, not an empty answer. The `rev` is resolved to a commit once,
 * first, and every listing and file is read from that commit, so a branch that moves during the walk
 * cannot make the reading span two commits.
 */
export async function findRegistryHostsAt(
  git: Pick<Git, 'commitAt' | 'folderAt' | 'fileAt'>,
  repo: string,
  rev: string,
): Promise<FoundHost[]> {
  return (await readHostsAtRev(git, repo, rev)).found;
}

/** What `findRegistryHostsAt` finds, and the hosts the scripts committed at `rev` download from. */
export async function readHostsAtRev(
  git: Pick<Git, 'commitAt' | 'folderAt' | 'fileAt'>,
  repo: string,
  rev: string,
): Promise<HostReading> {
  const commit = await git.commitAt(repo, rev);
  // Each folder is listed once, when the walk first reaches it, so the work stays within the walk's
  // depth and folder limits however big the tree is.
  // A folder is listed only when its parent's listing names it (a `.cargo` is looked for in every
  // folder the walk visits, and most hold none), so a walk makes about one git listing per folder.
  const listings = new Map<string, Promise<FolderAt>>();
  const folderAt = (folder: string): Promise<FolderAt> => {
    let listing = listings.get(folder);
    if (listing === undefined) {
      if (folder === '') {
        listing = git.folderAt(repo, commit, folder);
      } else {
        const slash = folder.lastIndexOf('/');
        const name = folder.slice(slash + 1);
        listing = folderAt(slash < 0 ? '' : folder.slice(0, slash)).then((parent) =>
          parent.folders.includes(name)
            ? git.folderAt(repo, commit, folder)
            : { files: [], folders: [] },
        );
      }
      listings.set(folder, listing);
    }
    return listing;
  };
  return readHosts({
    async read(file) {
      const slash = file.lastIndexOf('/');
      const folder = slash < 0 ? '' : file.slice(0, slash);
      const name = file.slice(slash + 1);
      const entry = (await folderAt(folder)).files.find((f) => f.name === name);
      if (entry === undefined || entry.bytes > MAX_FILE_BYTES) return null;
      const found = await git.fileAt(repo, commit, file, MAX_FILE_BYTES);
      return found.kind === 'file' ? found.text : null;
    },
    subfolders: async (folder) => [...(await folderAt(folder)).folders],
    fileNames: async (folder) => (await folderAt(folder)).files.map((f) => f.name).sort(),
  });
}

/** The host as a project may be given it, or null when the project may not. */
function allowable(host: string): string | null {
  try {
    return checkConcreteHost(host);
  } catch {
    return null;
  }
}
