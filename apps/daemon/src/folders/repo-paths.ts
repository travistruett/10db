import type { ProjectPart, RepoPath, RepoPathsDto } from '@10db/contracts';

// What the tree of parts leaves out, for the builder who needs one folder or file: read a folder at a time as it
// is opened, or found by a search.

/** The most one folder lists, and the most a search answers. */
const FOLDER_MAX = 500;
const FOUND_MAX = 50;

const byKindThenName = (a: RepoPath, b: RepoPath): number =>
  Number(a.file) - Number(b.file) || a.path.localeCompare(b.path);

const capped = (paths: readonly RepoPath[], max: number): RepoPathsDto => ({
  paths: paths.slice(0, max),
  more: Math.max(0, paths.length - max),
});

/**
 * What a folder holds directly that the tree doesn't already list. A folder whose every file is in a part listed
 * elsewhere is left out: opening it would show nothing.
 */
export function pathsWithin(
  files: readonly string[],
  parts: readonly Pick<ProjectPart, 'path'>[],
  folder: string,
): RepoPathsDto {
  const known = new Set(parts.map((p) => p.path));
  const inPart = (file: string): boolean => {
    for (let end = file.length; end > folder.length; end = file.lastIndexOf('/', end - 1))
      if (known.has(file.slice(0, end))) return true;
    return false;
  };
  const found = new Map<string, RepoPath>();
  for (const file of files) {
    if (!file.startsWith(`${folder}/`) || inPart(file)) continue;
    const end = file.indexOf('/', folder.length + 1);
    const path = end === -1 ? file : file.slice(0, end);
    found.set(path, { path, file: end === -1 });
  }
  return capped([...found.values()].sort(byKindThenName), FOLDER_MAX);
}

/** The folders and files whose path holds `q`, whatever its case: those named for it first, then the shortest. */
export function pathsNamed(files: readonly string[], q: string): RepoPathsDto {
  const wanted = q.toLowerCase();
  const found = new Map<string, RepoPath>();
  for (const file of files) {
    if (!file.toLowerCase().includes(wanted)) continue;
    found.set(file, { path: file, file: true });
    // The folders of the path up to the first that holds the words; the ones below it hold them only by it.
    for (let end = file.indexOf('/'); end !== -1; end = file.indexOf('/', end + 1)) {
      const folder = file.slice(0, end);
      if (!folder.toLowerCase().includes(wanted)) continue;
      found.set(folder, { path: folder, file: false });
      break;
    }
  }
  const named = ({ path }: RepoPath): boolean =>
    path
      .slice(path.lastIndexOf('/') + 1)
      .toLowerCase()
      .includes(wanted) || path.toLowerCase().endsWith(wanted);
  return capped(
    [...found.values()].sort(
      (a, b) =>
        Number(named(b)) - Number(named(a)) ||
        a.path.length - b.path.length ||
        a.path.localeCompare(b.path),
    ),
    FOUND_MAX,
  );
}
