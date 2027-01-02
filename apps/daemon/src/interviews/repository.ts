import {
  clipText,
  BasisKind,
  isWithin,
  type AreaDef,
  type InterviewEvidence,
  type ProjectPart,
} from '@10db/contracts';
import { basename, dirname } from 'node:path';
import { partTree } from '../folders';
import type { Git } from '../git';
import { isOpenBaseSecretName } from '../sandbox';
import type { Doc } from './find-question';
import type { Search } from './look-question';

export type RepositoryGit = Pick<Git, 'survey' | 'surveyTexts' | 'grepAt'>;

/** What the repository holds at HEAD, and which files its latest commits changed. */
export interface Repository {
  readonly path: string;
  readonly files: readonly string[];
  readonly commits: readonly (readonly string[])[];
  readonly parts: readonly ProjectPart[];
}

/** How many of the latest commits say where the work is. */
const RECENT_CHANGES = 200;

/** The documents agents read first, at the top of the repository and beside the code they are about. */
const DOC_NAMES: readonly string[] = [
  'AGENTS.md',
  'CLAUDE.md',
  'DESIGN.md',
  'PRODUCT.md',
  'README.md',
];
const MAX_DOCS = 8;
const DOC_CHARS = 9_000;

const MAX_PATHS = 500;
const FILE_LINES = 220;
const FILE_CHARS = 9_000;

/** A file that may hold keys: never read, and never shown in a count. */
const isSecret = (path: string): boolean => path.split('/').some(isOpenBaseSecretName);

/** More than any file read here needs; a bigger one is data or generated. */
const READ = { maxBytes: 256 * 1024, maxTotalBytes: 4 * 1024 * 1024 };

/** Matches of one search past this say no more than that there are many. */
const MAX_MATCHES = 200;
const SHOWN_MATCHES = 3;

/** Files that say nothing about how the builder wants things: tests, generated code, data and pictures. */
const NOT_TELLING =
  /(^|\/)(__tests__|__mocks__|__snapshots__|tests?|e2e|fixtures|generated|node_modules|vendor|dist|build|migrations|drizzle)\/|\.(test|spec|stories|min|gen|d)\.[^/]+$|(^|\/)[^/]*(lock|-lock)\.[^/]+$|\.(png|jpe?g|gif|webp|svg|ico|icns|pdf|woff2?|ttf|lock|map|snap|csv|parquet|mp4|sqlite)$/i;

export async function readRepository(
  git: RepositoryGit,
  path: string,
  areas: readonly AreaDef[],
  /** Parts records name, which the tree keeps in sight. */
  named: readonly string[],
  signal: AbortSignal,
): Promise<Repository> {
  const survey = await git.survey(path, RECENT_CHANGES, signal);
  if ('refused' in survey) return { path, files: [], commits: [], parts: [] };
  return {
    path,
    files: survey.files,
    commits: survey.commits,
    parts: partTree(survey.files, survey.commits, areas, named),
  };
}

async function texts(
  git: RepositoryGit,
  repo: Repository,
  paths: readonly string[],
  cut: (text: string) => string,
  signal: AbortSignal,
): Promise<Doc[]> {
  const wanted = paths.filter((p) => !isSecret(p));
  const read = await git.surveyTexts(repo.path, wanted, { ...READ, signal });
  return wanted.flatMap((path) => {
    const text = read.texts.get(path);
    return text === undefined ? [] : [{ path, text: cut(text) }];
  });
}

/** The instruction documents at the top of the repository, and those in or above `parts`. */
export function readDocs(
  git: RepositoryGit,
  repo: Repository,
  parts: readonly string[],
  signal: AbortSignal,
): Promise<Doc[]> {
  const about = (file: string): boolean => {
    const folder = dirname(file);
    return folder === '.' || parts.some((p) => isWithin(p, folder) || isWithin(folder, p));
  };
  const docs = repo.files
    .filter((f) => DOC_NAMES.includes(basename(f)) && about(f))
    .toSorted((a, b) => a.split('/').length - b.split('/').length)
    .slice(0, MAX_DOCS);
  return texts(git, repo, docs, (text) => clipText(text, DOC_CHARS), signal);
}

/** The paths a subject's code could be in, the ones changed most lately first to be kept when there are many. */
export function tellingPaths(repo: Repository, parts: readonly string[]): string[] {
  const changes = new Map<string, number>();
  for (const commit of repo.commits)
    for (const file of commit) changes.set(file, (changes.get(file) ?? 0) + 1);
  return repo.files
    .filter((f) => !NOT_TELLING.test(f) && !isSecret(f))
    .filter((f) => parts.length === 0 || parts.some((p) => isWithin(f, p)))
    .toSorted((a, b) => (changes.get(b) ?? 0) - (changes.get(a) ?? 0) || a.length - b.length)
    .slice(0, MAX_PATHS)
    .toSorted();
}

export const readFiles = (
  git: RepositoryGit,
  repo: Repository,
  paths: readonly string[],
  signal: AbortSignal,
): Promise<Doc[]> =>
  texts(
    git,
    repo,
    paths,
    (text) => clipText(text.split('\n').slice(0, FILE_LINES).join('\n'), FILE_CHARS),
    signal,
  );

/** Counts each search in the files at HEAD. One git can't run, or that fails, says nothing and is left out. */
export async function countInCode(
  git: RepositoryGit,
  repo: Repository,
  searches: readonly Search[],
  signal: AbortSignal,
): Promise<InterviewEvidence[]> {
  const counted: InterviewEvidence[] = [];
  for (const { shows, regex, globs } of searches) {
    signal.throwIfAborted();
    const read = await git
      .grepAt(repo.path, 'HEAD', [{ regex, globs }], MAX_MATCHES, signal)
      .catch(() => null);
    signal.throwIfAborted();
    const answer = read?.answers[0];
    if (answer === undefined || answer.refused) continue;
    const { capped } = answer;
    const matches = answer.matches.filter((m) => !isSecret(m.path));
    const files = new Set(matches.map((m) => m.path)).size;
    const such = matches
      .slice(0, SHOWN_MATCHES)
      .map((m) => `${m.path}:${String(m.line)} “${m.text}”`)
      .join('; ');
    counted.push({
      kind: BasisKind.Code,
      text:
        matches.length === 0
          ? `None found: ${shows}.`
          : `${capped ? 'More than ' : ''}${String(matches.length)} in ${String(files)} ${files === 1 ? 'file' : 'files'}: ${shows}. Such as ${such}`,
      record: null,
    });
  }
  return counted;
}
