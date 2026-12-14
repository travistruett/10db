import { BoardStatus, ExternalKind, listReachSearch, TaskStatus } from '@10db/contracts';
import { z } from 'zod';
import { LinkedTaskView } from './api-views';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { read } from './detail-commands';
import { TendbError } from './errors';
import { parkedOf } from './parked';
import { onlyProjectByRef } from './project-ref';

const LINKED_USAGE = usageOf('linked');
/** The shape `linked` prints; it goes up when a field is renamed or removed. */
const LINKED_FORMAT = 1;
/** The most keys one call takes. */
const MAX_KEYS = 100;
/** A Linear issue key: the team's key, a dash and the issue's number. */
const ISSUE_KEY = /^[A-Z][A-Z0-9]*-[1-9][0-9]*$/;
/** The longest key a task's link holds. */
const MAX_KEY_LENGTH = 64;

/** Refuses the whole list for one bad key, before anything is read. */
function checkKeys(keys: readonly string[]): void {
  if (keys.length > MAX_KEYS) {
    throw new TendbError(
      `linked takes at most ${String(MAX_KEYS)} keys; got ${String(keys.length)}`,
    );
  }
  const bad = keys.find((key) => key.length > MAX_KEY_LENGTH || !ISSUE_KEY.test(key));
  if (bad !== undefined) {
    throw new TendbError(
      `${bad} isn't a Linear issue key (such as AMP-56). usage: ${LINKED_USAGE}`,
    );
  }
}

function linkedTask(row: LinkedTaskView) {
  const { id, title, external, workstreamId, dependsOn, unmetDependencies, boardColumnId } = row;
  // A settled row is a task done and merged, which is what both states say.
  const states =
    row.settled === true
      ? { status: TaskStatus.Done, boardStatus: BoardStatus.Done }
      : { status: row.status, boardStatus: row.boardStatus };
  return {
    id,
    title,
    ...states,
    parked: parkedOf({ ...states, boardColumnId }),
    external,
    workstreamId: workstreamId ?? null,
    dependsOn,
    unmetDependencies,
  };
}

/**
 * The task of one project linked to each Linear issue key, as JSON: a `found: false` result for a key no
 * task carries. A task's link is the only match, never its title or text. One read of the project's whole
 * task list, however many keys, and nothing is printed unless every key has its answer. Reads only.
 */
export async function linkedCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [ref, ...keys] = args;
  if (ref === undefined || keys.length === 0) throw new TendbError(`usage: ${LINKED_USAGE}`);
  checkKeys(keys);
  const project = await onlyProjectByRef(deps, ref);
  const rows = await read(
    deps,
    `/projects/${project.id}/tasks${listReachSearch({ history: true })}`,
    z.array(LinkedTaskView),
  );
  const results = keys.map((key) => {
    const [row, ...others] = rows.filter(
      (r) => r.external?.kind === ExternalKind.Linear && r.external.id === key,
    );
    if (row === undefined) return { key, found: false };
    if (others.length > 0) {
      const ids = [row, ...others].map((r) => r.id).join(', ');
      throw new TendbError(`More than one task in ${project.name} is linked to ${key}: ${ids}`);
    }
    return { key, found: true, task: linkedTask(row) };
  });
  const { id, name } = project;
  deps.out(JSON.stringify({ format: LINKED_FORMAT, project: { id, name }, results }, null, 2));
}
