import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { TaskDto, TaskId } from '@10db/contracts';
import { getTask, openDependentsOf, type DbReader } from '@10db/db';
import { autoFiledPrerequisiteOf } from '../inbox';
import { pathsOf } from './not-now-match';
import { wordOverlap } from './word-overlap';

/** Why a lane's prerequisite is asked of the builder rather than filed. */
export const ChainStopWhy = {
  /** The lane's task is itself a prerequisite 10db filed. */
  Nested: 'nested',
  /** It names what an ancestor already needs and nobody has made. */
  Repeated: 'repeated',
  /** The lane said only the builder can make it. */
  NeedsBuilder: 'needs_builder',
} as const;
export type ChainStopWhy = (typeof ChainStopWhy)[keyof typeof ChainStopWhy];

/** The share of title words a prerequisite must share with an ancestor's to ask for the same thing. */
const SAME_THING_TITLE = 0.65;

const URLS = /https?:\/\/\S+/g;

export interface ChainStop {
  readonly why: ChainStopWhy;
  /** The lane's task, then the tasks waiting on it, nearest first. */
  readonly chain: readonly TaskDto[];
  /** The missing path or the ancestor's title the prerequisite repeats; null when nested. */
  readonly shared: string | null;
}

/**
 * The lane's task and every open task that waits on it, through dependencies and the task each auto-filed
 * prerequisite was filed for, nearest first.
 */
export function ancestorsOf(db: DbReader, laneTaskId: TaskId): readonly TaskDto[] {
  const seen = new Set<TaskId>([laneTaskId]);
  const out: TaskDto[] = [];
  for (const queue = [laneTaskId]; queue.length > 0;) {
    const id = queue.shift();
    if (id === undefined) break;
    const task = getTask(db, id);
    out.push(task);
    const parent = autoFiledPrerequisiteOf(task);
    const up = [...(parent === null ? [] : [parent]), ...openDependentsOf(db, id).map((d) => d.id)];
    for (const next of up) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return out;
}

function missing(path: string, checkout: string | null): boolean {
  if (path.startsWith('~')) return !existsSync(join(homedir(), path.slice(1)));
  if (isAbsolute(path)) return !existsSync(path);
  return checkout === null || !existsSync(join(checkout, path));
}

function namedPaths(text: string): Set<string> {
  return pathsOf(text.replace(URLS, ' '));
}

/**
 * Whether a lane's prerequisite should be asked of the builder instead of filed: its lane's task is itself
 * an auto-filed prerequisite, or it names a path an ancestor names that the lane's checkout lacks, or its
 * title reads like an ancestor's. Null when it can be filed.
 */
export function chainStop(
  db: DbReader,
  laneTaskId: TaskId,
  ask: { readonly title: string; readonly body: string },
  checkout: string | null,
): ChainStop | null {
  const chain = ancestorsOf(db, laneTaskId);
  const lane = chain[0];
  if (lane === undefined) return null;
  if (autoFiledPrerequisiteOf(lane) !== null)
    return { why: ChainStopWhy.Nested, chain, shared: null };
  const asked = namedPaths(`${ask.title}\n${ask.body}`);
  for (const ancestor of chain) {
    const named = namedPaths(`${ancestor.title}\n${ancestor.description}`);
    const path = [...asked].find((p) => named.has(p) && missing(p, checkout));
    if (path !== undefined) return { why: ChainStopWhy.Repeated, chain, shared: path };
    if (wordOverlap(ask.title, ancestor.title) >= SAME_THING_TITLE)
      return { why: ChainStopWhy.Repeated, chain, shared: ancestor.title };
  }
  return null;
}
