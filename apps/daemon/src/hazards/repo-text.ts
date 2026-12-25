import type { Git } from '../git';

/** The most files read, the most bytes of any one file, and the most text kept in all. */
const MAX_FILES = 60;
const MAX_FILE_BYTES = 48 * 1024;
const MAX_TOTAL_CHARS = 300_000;
/** The most bytes of a file read whole, to see what it still names. */
const MAX_WHOLE_BYTES = 4 * 1024 * 1024;
/** The most lines of a file the model is given, and the most characters of a line. */
const MAX_LINES = 400;
const MAX_LINE_CHARS = 240;
/** The most tracked files looked through and the most helper-script names listed. */
const MAX_TRACKED = 100_000;
const MAX_SCRIPTS = 80;

/** What the model reads: the repository's own words, as data. */
export interface RepoText {
  /** The commit every file was read from. */
  readonly commit: string;
  readonly tracked: readonly string[];
  /** Each file read, line by line (line 1 is `lines[0]`). */
  readonly files: readonly { readonly path: string; readonly lines: readonly string[] }[];
  /** Paths of helper scripts, named and not read. */
  readonly scripts: readonly string[];
  /** Files that matched and were not read: a link, over the size cap, or past a limit. */
  readonly skipped: number;
}

const base = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** How early a file is read: its instructions first, then the files that name commands. */
function rank(path: string): number | null {
  const name = base(path);
  if (name === 'AGENTS.md' || name === 'CLAUDE.md') return 0;
  if (/^(?:GNUmakefile|makefile|Makefile)$/u.test(name) || name.endsWith('.mk')) return 1;
  if (/^(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml$/u.test(name)) return 2;
  if (/^(?:justfile|Taskfile\.ya?ml)$/u.test(name)) return 2;
  if (name === 'package.json' && path.split('/').length <= 4) return 3;
  if (/^(?:README|CONTRIBUTING)\.md$/u.test(name) && path.split('/').length <= 2) return 4;
  if (path.startsWith('docs/') && name.endsWith('.md'))
    return /dev|migrat|database|setup|docker|contribut|lock|depend/iu.test(path) ? 4 : 5;
  return null;
}

const SCRIPT_FOLDERS = /(?:^|\/)(?:scripts|bin|tools)\/[^/]+$/u;
const SCRIPT_FILE = /\.(?:py|sh|js|mjs|ts|rb|pl)$/u;

/** A helper script outside any folder named for scripts is found by its name beside `AGENTS.md`'s folder. */
function isScript(path: string): boolean {
  return (
    SCRIPT_FOLDERS.test(path) ||
    (SCRIPT_FILE.test(path) &&
      /(?:^|\/)[^/]*(?:export|migrat|lock|seed|generate)[^/]*$/iu.test(path))
  );
}

function cut(line: string): string {
  return line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS - 1)}…` : line;
}

/**
 * Each of `paths` as `commit` holds it, whole, for a check in code: no model reads it, so no text
 * budget or line cut applies. A path that is not a regular file of at most `MAX_WHOLE_BYTES` is absent.
 */
export async function readWholeFiles(
  git: Pick<Git, 'fileAt' | 'operation'>,
  repoPath: string,
  commit: string,
  paths: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  return git.operation(async () => {
    const texts = new Map<string, string>();
    for (const path of new Set(paths)) {
      const found = await git.fileAt(repoPath, commit, path, MAX_WHOLE_BYTES);
      if (found.kind === 'file') texts.set(path, found.text);
    }
    return texts;
  });
}

/**
 * The repository's text for an assessment, read from the object store of the commit HEAD names:
 * the tracked file list, the instruction files, makefiles, compose files, manifests and development
 * docs, and the names of helper scripts. Nothing is run and no link is followed; every file and line
 * is size-capped. Null when git will not read the repository or it holds no file.
 */
export async function readRepoText(
  git: Pick<Git, 'survey' | 'commitAt' | 'fileAt' | 'operation'>,
  repoPath: string,
): Promise<RepoText | null> {
  return git.operation(async () => {
    const commit = await git.commitAt(repoPath, 'HEAD');
    const survey = await git.survey(repoPath, 0);
    if ('refused' in survey || survey.files.length === 0) return null;
    if ((await git.commitAt(repoPath, 'HEAD')) !== commit) return null;
    const tracked = survey.files.slice(0, MAX_TRACKED);
    const wanted = tracked
      .flatMap((path) => {
        const order = rank(path);
        return order === null ? [] : [{ path, order }];
      })
      .sort((a, b) => a.order - b.order || a.path.localeCompare(b.path));
    const limited = wanted.slice(0, MAX_FILES);
    const files: { path: string; lines: string[] }[] = [];
    let skipped = Math.max(0, wanted.length - MAX_FILES);
    let chars = 0;
    for (const [index, { path }] of limited.entries()) {
      if (chars >= MAX_TOTAL_CHARS) {
        skipped += limited.length - index;
        break;
      }
      const found = await git.fileAt(repoPath, commit, path, MAX_FILE_BYTES);
      if (found.kind !== 'file') {
        skipped += 1;
        continue;
      }
      const all = found.text.split('\n');
      // The newline that ends the last line starts no line of its own.
      if (all.at(-1) === '') all.pop();
      const available = all.slice(0, MAX_LINES).map(cut);
      const lines: string[] = [];
      for (const line of available) {
        if (chars + line.length + 1 > MAX_TOTAL_CHARS) break;
        lines.push(line);
        chars += line.length + 1;
      }
      if (lines.length > 0) files.push({ path, lines });
      if (lines.length < available.length) {
        if (lines.length === 0) skipped += 1;
        skipped += limited.length - index - 1;
        break;
      }
    }
    const scripts = tracked.filter(isScript).sort().slice(0, MAX_SCRIPTS);
    return { commit, tracked, files, scripts, skipped };
  });
}
