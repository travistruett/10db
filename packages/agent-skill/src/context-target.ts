import { ProjectId } from '@10db/contracts';
import { z } from 'zod';
import { ProjectView } from './api-views';
import { isOption } from './command-arguments';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { AppUnreachableError, TendbError } from './errors';

// What `context` is pointed at: its arguments, and for `--require-match` the one project it may read.

export interface ContextArguments {
  /** The folder `--cwd` names; undefined means the current one. */
  readonly dir: string | undefined;
  readonly requireMatch: boolean;
}

/** Reads `context`'s line, refusing anything it would not read as typed, before git, a file or the app. */
export function contextArguments(args: readonly string[]): ContextArguments {
  const refuse = (): never => {
    throw new TendbError(`usage: ${usageOf('context')}`);
  };
  let dir: string | undefined;
  let requireMatch = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--require-match' && !requireMatch) requireMatch = true;
    else if (arg === '--cwd' && dir === undefined) {
      const value = args[i + 1];
      dir = !value || isOption(value) ? refuse() : value;
      i += 1;
    } else refuse();
  }
  return { dir, requireMatch };
}

// Fixed words: a strict refusal names no project, ID or path, and repeats nothing the app sent.
const refusal = (why: string): TendbError =>
  new TendbError(`context --require-match: ${why}; nothing is printed.`);

/** `GET /projects` for a strict read: a reply the skill can't use is never quoted. */
export async function strictProjects(deps: CommandDeps): Promise<ProjectView[]> {
  const unreadable = () => refusal("the 10db app's project list can't be read");
  let raw: unknown;
  try {
    raw = await deps.api('GET', '/projects');
  } catch (e) {
    // The app not running, its token and its skill version are said in words that name no project.
    if (e instanceof AppUnreachableError) throw e;
    if (e instanceof TendbError && (e.status === 401 || e.status === 409)) throw e;
    throw unreadable();
  }
  const parsed = z.array(ProjectView).safeParse(raw);
  if (!parsed.success) throw unreadable();
  return parsed.data;
}

function isFolder(deps: CommandDeps, path: string): boolean {
  try {
    deps.realpath(path);
  } catch {
    return false;
  }
  try {
    deps.fileSize(path);
    return false;
  } catch {
    // `fileSize` answers only for a regular file.
    return true;
  }
}

/** Refuses unless the folder exists and exactly one project, with a valid ID, matches it. */
export function requireOneProject(
  deps: CommandDeps,
  folder: string,
  matching: readonly ProjectView[],
): void {
  if (!isFolder(deps, folder)) throw refusal("the folder doesn't exist or isn't a folder");
  const [only, ...others] = matching;
  if (!only) throw refusal('no project matches this folder');
  if (others.length > 0) throw refusal('more than one project matches this folder');
  if (!ProjectId.safeParse(only.id).success) throw refusal("the matching project's ID isn't valid");
}
