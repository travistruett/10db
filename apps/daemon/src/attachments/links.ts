import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, normalize } from 'node:path';
import {
  InvalidError,
  TaskLinkKind,
  type PermissionRuleDto,
  type TaskId,
  type TaskLinkDto,
  type TaskLinkId,
} from '@10db/contracts';
import {
  deleteTaskLink,
  getTask,
  insertTaskLink,
  listTaskLinks,
  type DbReader,
  type TaskLinkRow,
} from '@10db/db';
import type { StateStore } from '../events';
import { expandHome, isEqualOrUnder, isSandboxPath, protectedReads } from '../sandbox';

// A file or folder linked to a task: a living document 10db never copies. Only its path is kept. Each
// session on the task reads what is there when it starts, in place and read-only, through the same read
// list a project's stored Read rules open in the Claude and Codex sandboxes alike.

export interface LinkDeps {
  readonly state: StateStore;
  /** The builder's home: a link names a path in it. */
  readonly home: string;
  readonly dataDir: string;
}

/** The folders macOS keeps from the daemon unless the builder grants each by hand. */
const MAC_PROTECTED_FOLDERS = ['Downloads', 'Desktop', 'Documents'] as const;

const GLOB_CHARACTER = /[*?[\]{}]/;

/** What is at `path` now, and its real path when something is. */
function read(path: string): { readonly kind: TaskLinkKind; readonly real: string | null } {
  try {
    const real = realpathSync(path);
    return {
      kind: statSync(real).isDirectory() ? TaskLinkKind.Folder : TaskLinkKind.File,
      real,
    };
  } catch {
    return { kind: TaskLinkKind.Gone, real: null };
  }
}

/** Why a path can't be linked, in the builder's words; null when it can. */
function refusal(deps: Pick<LinkDeps, 'home' | 'dataDir'>, path: string): string | null {
  if (!isAbsolute(path)) return `Give an absolute path, or one under ~/, not ${path}`;
  if (GLOB_CHARACTER.test(path)) return 'Name one file or folder, with no glob characters';
  if (!isEqualOrUnder(path, deps.home) || isEqualOrUnder(deps.home, path))
    return `${path} can't be linked: link a file or folder inside your home folder, not the home folder itself`;
  for (const folder of MAC_PROTECTED_FOLDERS)
    if (isEqualOrUnder(path, join(deps.home, folder)))
      return `${path} can't be linked: macOS keeps ${folder} from 10db, so no session could read it. Move it to another folder in your home, or attach a copy instead`;
  const found = read(path);
  if (found.real === null) return `${path} can't be linked: nothing is there, or it can't be read`;
  const closed = [
    ...protectedReads({ home: deps.home, dataDir: deps.dataDir, configDirs: [] }),
    join(deps.home, '.10db'),
  ];
  for (const spelling of [path, found.real])
    for (const secret of closed)
      if (isEqualOrUnder(spelling, secret) || isEqualOrUnder(secret, spelling))
        return `${path} can't be linked: it is or holds ${secret}, which 10db never lets a session read`;
  if (!isSandboxPath(found.real)) return `${path} can't be linked: a sandbox can't open that path`;
  return null;
}

const toDto = (row: TaskLinkRow): TaskLinkDto => ({
  id: row.id,
  taskId: row.taskId,
  path: row.path,
  kind: read(row.path).kind,
  createdAt: row.createdAt,
});

/**
 * Links a file or folder in the builder's home to a task. Throws NotFoundError for an unknown task and
 * InvalidError, saying why, for a path that can't be linked: outside the home, under a folder macOS keeps
 * from the daemon, gone, or one that is or holds what no session may read.
 */
export function addTaskLink(deps: LinkDeps, taskId: TaskId, spelled: string): TaskLinkDto {
  getTask(deps.state.db, taskId);
  const path = normalize(expandHome(spelled.trim(), deps.home));
  const why = refusal(deps, path);
  if (why !== null) throw new InvalidError(why);
  return toDto(deps.state.write((ctx) => insertTaskLink(ctx, taskId, path)));
}

/** The task's links, oldest first, each with what is at its path now; NotFoundError for an unknown task. */
export function taskLinks(db: DbReader, taskId: TaskId): TaskLinkDto[] {
  getTask(db, taskId);
  return listTaskLinks(db, taskId).map(toDto);
}

/** Takes a link off a task: later sessions no longer read it. NotFoundError when the task holds none such. */
export function removeTaskLink(
  deps: Pick<LinkDeps, 'state'>,
  taskId: TaskId,
  id: TaskLinkId,
): void {
  deps.state.write((ctx) => {
    deleteTaskLink(ctx, taskId, id);
  });
}

/** A task's link as a session finds it. */
export interface LinkForSession {
  readonly path: string;
  readonly kind: TaskLinkKind;
}

/**
 * The task's links for a session starting now, and the Read rules that open the ones still there: each
 * path as written and resolved, so the sandbox opens what the path leads to. A link whose target is gone,
 * or that can no longer be linked, opens nothing and is named as gone.
 */
export function linksForSession(
  deps: Pick<LinkDeps, 'home' | 'dataDir'>,
  db: DbReader,
  taskId: TaskId,
): {
  readonly links: readonly LinkForSession[];
  readonly rules: readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
} {
  const links: LinkForSession[] = [];
  const paths = new Set<string>();
  for (const row of listTaskLinks(db, taskId)) {
    const found = read(row.path);
    if (found.real === null || refusal(deps, row.path) !== null) {
      links.push({ path: row.path, kind: TaskLinkKind.Gone });
      continue;
    }
    links.push({ path: row.path, kind: found.kind });
    paths.add(row.path);
    paths.add(found.real);
  }
  return { links, rules: [...paths].map((pattern) => ({ toolName: 'Read', pattern })) };
}
