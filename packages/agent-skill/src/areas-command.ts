import { matchesGlob } from 'node:path';
import { areaGlobCovers, hasGitPartIn } from '@10db/contracts';
import type { ProjectView } from './api-views';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';
import { onlyProjectByRef } from './project-ref';
import { repoPath } from './repo-path';

const USAGE = usageOf('areas');
const JSON_FLAG = '--json';

interface Request {
  readonly ref: string;
  readonly paths: readonly string[];
  readonly json: boolean;
}

/**
 * The line as typed, every part judged before the app is asked. A word starting with a dash is never a
 * path: a file so named is given with `./` before it.
 */
function requestOf(args: readonly string[]): Request {
  const words: string[] = [];
  let json = false;
  for (const arg of args) {
    if (arg === JSON_FLAG) {
      if (json) throw new TendbError(`${JSON_FLAG} is given twice. usage: ${USAGE}`);
      json = true;
      continue;
    }
    if (arg.startsWith('-')) throw new TendbError(`Unsupported option ${arg}. usage: ${USAGE}`);
    words.push(arg);
  }
  const [ref, ...paths] = words;
  if (!ref || paths.length === 0) throw new TendbError(`usage: ${USAGE}`);
  return { ref, paths: paths.map((path) => repoPath(path, 'areas')), json };
}

/** Spells a name as this file system compares it, as the daemon's `classifyPath` does. */
function fold(text: string): string {
  const composed = text.normalize('NFC');
  return process.platform === 'darwin' || process.platform === 'win32'
    ? composed.toLowerCase()
    : composed;
}

/**
 * The areas a repository path falls in, by the rules of the daemon's `classifyPath`: every ordinary area
 * with a glob that covers it, else the catch-all. A path with a `.git` part is in none.
 */
function areasOf(areas: ProjectView['areas'], rel: string): string[] {
  const path = fold(rel);
  const held = areas
    .filter((a) => a.catchAll !== true)
    .filter((a) => a.globs.some((glob) => areaGlobCovers(path, fold(glob), { matchesGlob, fold })))
    .map((a) => a.name);
  const rest = areas.find((a) => a.catchAll === true);
  return held.length === 0 && rest !== undefined && !hasGitPartIn(path, fold) ? [rest.name] : held;
}

/** Says which areas of a project each path falls in. It reads the projects and writes nothing. */
export async function areasCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const request = requestOf(args);
  const project = await onlyProjectByRef(deps, request.ref);
  const files = request.paths.map((path) => ({ path, areas: areasOf(project.areas, path) }));
  if (request.json) {
    const { id, name } = project;
    deps.out(JSON.stringify({ project: { id, name }, files }, null, 2));
    return;
  }
  for (const { path, areas } of files)
    deps.out(`${path}\t${areas.length > 0 ? areas.join(', ') : '(no area)'}`);
}
