import { posix } from 'node:path';
import type { ProjectDto } from '@10db/contracts';
import type { Git } from '../git';
import {
  MAKEFILE_NAMES,
  parseRules,
  within,
  withoutComments,
  withoutDirectives,
  type MakeRule,
  type ReadRepoFile,
} from '../trust';

/** The most of a Makefile or script read from the base to see whether a gate calls docker. */
export const MAX_DOCKER_SCAN_BYTES = 256 * 1024;

// `docker`, `docker-compose` and `docker compose` as a command; not `dockerfile`, `.dockerignore`
// or a directory named `docker/`.
const DOCKER = /(?<![\w.-])docker(?:-compose)?(?![\w./-])/;
const MAKE_CALL = /(?:^|[\s;&|(])(?:\$\(MAKE\)|make)(?=\s|$)([^\n;&|)]*)/g;
const SCRIPT_TOKEN = /(?:^|[\s;&|(])(\.\/[\w@./-]+|[\w@./-]+\.(?:sh|bash))(?=$|[\s;&|)])/g;
const CD_DIR = /(?:^|[\s;&|(])cd\s+([\w@./-]+)/g;
const MAX_DEPTH = 4;
const MAX_READS = 24;

/**
 * Whether a gate command is seen to call Docker: it says so itself, or the Makefile target or script
 * it runs does, followed a few levels deep (`make -C dir target`, `$(MAKE)`, the targets a target
 * needs, a script named in a recipe). `read` is given repository-relative paths; the caller reads the
 * committed base, never the working tree, which a lane can write: a lane's own edit must not be what
 * turns Docker on. A path that leaves the repository is not followed. Comments are not read.
 */
export async function callsDocker(command: string, read: ReadRepoFile): Promise<boolean> {
  // What was visited (targets), and each file read once, so a loop ends and a long chain is bounded.
  const seen = new Set<string>();
  const files = new Map<string, string | null>();
  const readOnce = async (path: string): Promise<string | null> => {
    if (files.has(path)) return files.get(path) ?? null;
    if (files.size >= MAX_READS) return null;
    const text = await read(path);
    files.set(path, text);
    return text;
  };

  async function scanText(text: string, dir: string, depth: number): Promise<boolean> {
    const code = withoutComments(text);
    if (DOCKER.test(code)) return true;
    if (depth >= MAX_DEPTH) return false;
    // The directories a command line says it works in: its own, and each `cd` in it.
    const dirs = [dir, ...[...code.matchAll(CD_DIR)].map((m) => within(dir, m[1] ?? ''))].filter(
      (d): d is string => d !== null,
    );
    for (const call of code.matchAll(MAKE_CALL)) {
      const words = (call[1] ?? '')
        .trim()
        .split(/\s+/)
        .filter((w) => w !== '');
      let makeDir = dir;
      const targets: string[] = [];
      for (let i = 0; i < words.length; i++) {
        const word = words[i] ?? '';
        if (word === '-C' || word === '--directory') {
          makeDir = within(dir, words[++i] ?? '') ?? makeDir;
        } else if (word.startsWith('--directory=')) {
          makeDir = within(dir, word.slice('--directory='.length)) ?? makeDir;
        } else if (!word.startsWith('-') && !word.includes('=')) {
          targets.push(word);
        }
      }
      for (const target of targets) if (await scanTarget(makeDir, target, depth + 1)) return true;
    }
    for (const token of code.matchAll(SCRIPT_TOKEN)) {
      for (const base of dirs) {
        const path = within(base, token[1] ?? '');
        if (path === null) continue;
        const script = await readOnce(path);
        if (script !== null && (await scanText(script, posix.dirname(path), depth + 1)))
          return true;
      }
    }
    return false;
  }

  async function scanTarget(dir: string, target: string, depth: number): Promise<boolean> {
    if (depth > MAX_DEPTH) return false;
    let rules: Map<string, MakeRule[]> | null = null;
    for (const name of MAKEFILE_NAMES) {
      const path = within(dir, name);
      const text = path === null ? null : await readOnce(path);
      if (text !== null) {
        rules = parseRules(text);
        break;
      }
    }
    const key = `target:${dir}:${target}`;
    if (rules === null || seen.has(key)) return false;
    seen.add(key);
    for (const rule of rules.get(target) ?? []) {
      // A directive line is make's test, not a command: `ifeq ($(RUNNER),docker)` runs nothing.
      if (await scanText(withoutDirectives(rule.recipe), dir, depth)) return true;
      for (const needed of rule.prerequisites)
        if (await scanTarget(dir, needed, depth + 1)) return true;
    }
    return false;
  }

  return scanText(command, '', 0);
}

/**
 * The commit `refs/remotes/origin/<base>` is at, found by that exact name (`Git.remoteTrackingCommit`),
 * or null when there is none. Never a guessed name: git takes a local branch or tag named
 * `origin/<base>`, or `refs/remotes/origin/<base>` under `refs/heads/`, for a short or missing one,
 * and a lane can make either.
 */
export async function originBaseCommit(
  git: Git,
  repoPath: string,
  baseBranch: string,
): Promise<string | null> {
  try {
    return await git.remoteTrackingCommit(repoPath, baseBranch);
  } catch {
    return null;
  }
}

/**
 * A reader of the files in `commit`, at most `maxBytes` of each: null for one that is absent, no plain file or
 * unreadable.
 */
export function commitReader(
  git: Git,
  repoPath: string,
  commit: string,
  maxBytes: number,
): ReadRepoFile {
  return async (path) => {
    try {
      const file = await git.fileAt(repoPath, commit, path, maxBytes);
      return file.kind === 'file' ? file.text : null;
    } catch {
      return null;
    }
  };
}

/**
 * Whether the project's gate is seen to call Docker in `origin/<base>`, as the auto switch reads it
 * before a gate runs (`callsDocker`), its files read from the remote-tracking branch's commit only;
 * with no such branch only the command's own text, the builder's, counts. False with no gate and
 * when git can't say.
 */
export async function gateCallsDocker(
  git: Git,
  project: Pick<ProjectDto, 'repoPath' | 'baseBranch' | 'gateCommand'>,
): Promise<boolean> {
  return commandCallsDocker(git, project, project.gateCommand);
}

/**
 * Whether one of the project's own commands (its gate, its app's start command) is seen to call
 * Docker in `origin/<base>`, read as `gateCallsDocker` reads a gate. False for no command and when
 * git can't say.
 */
export async function commandCallsDocker(
  git: Git,
  project: Pick<ProjectDto, 'repoPath' | 'baseBranch'>,
  command: string | null,
): Promise<boolean> {
  if (command === null) return false;
  const commit = await originBaseCommit(git, project.repoPath, project.baseBranch);
  // With no remote-tracking commit no file is read: only the command's own text counts.
  const read: ReadRepoFile =
    commit === null
      ? () => Promise.resolve(null)
      : commitReader(git, project.repoPath, commit, MAX_DOCKER_SCAN_BYTES);
  try {
    return await callsDocker(command, read);
  } catch {
    return false;
  }
}
