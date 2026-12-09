import { QueueWaitKind } from '@10db/contracts';
import type { LaneFigures } from './lanes';

const BLOCKED_NAMES: Record<string, string> = {
  [QueueWaitKind.Claim]: 'area and hazard claims held by other runs',
  [QueueWaitKind.Dependency]: 'prerequisites (tasks waiting on unfinished tasks)',
  [QueueWaitKind.Copy]: "a batch's copy that was not ready",
  [QueueWaitKind.Folder]: "the builder's folder, held by a chat or 10db's own git work",
  [QueueWaitKind.KeptWork]: "a task's saved work being put back first",
  [QueueWaitKind.Account]: 'the account (signing in, paused or at its limit)',
  [QueueWaitKind.Pass]: 'a UI Workbench pass',
  [QueueWaitKind.Ceiling]: "the project's daily ceiling, which the builder sets",
  [QueueWaitKind.Update]: 'a waiting app update',
  [QueueWaitKind.Checkout]: "a task's checkout or worktree",
  [QueueWaitKind.Parked]: 'tasks the builder parked',
  [QueueWaitKind.Turn]: 'another task going first',
  [QueueWaitKind.Before]: 'a before picture being taken before a first session',
};
const ELIGIBLE_NAMES: Record<string, string> = {
  [QueueWaitKind.Machine]: 'memory and load (the Mac was too loaded to start work)',
  [QueueWaitKind.Gate]: 'the check slot (one check runs at a time)',
};

const hours = (minutes: number): string => (minutes / 60).toFixed(1);

/**
 * The night's binding constraint in plain words: what the most project-minutes of queued work waited on while
 * lanes could not take it. Lanes at their limit, the machine's lane cap, and each wait the scheduler named count
 * alike; nothing waiting means lanes were limited by demand.
 */
export function bindingConstraint(
  projects: ReadonlyMap<string, LaneFigures>,
  machineLaneCap: number,
): string {
  const candidates = new Map<string, number>();
  const add = (name: string, minutes: number): void => {
    if (minutes > 0) candidates.set(name, (candidates.get(name) ?? 0) + minutes);
  };
  for (const [project, lane] of projects) {
    add(`lanes: ${project} at its limit of ${String(lane.laneCap)}`, lane.atProjectCap);
    add(`lanes: the Mac's cap of ${String(machineLaneCap)} running at once`, lane.machineLanesFull);
    for (const [kind, minutes] of lane.blockedByKind)
      add(BLOCKED_NAMES[kind] ?? `waiting on ${kind}`, minutes);
    for (const [kind, minutes] of lane.eligibleByKind)
      add(
        ELIGIBLE_NAMES[kind] ?? 'the scheduler (a free lane and startable work, nothing started)',
        minutes,
      );
  }
  const ranked = [...candidates].sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  if (top === undefined)
    return 'None: no queued work waited for a lane, so lanes were limited by demand, not by a constraint.';
  const second = ranked[1];
  return (
    `${top[0]}: queued work waited on it for ${hours(top[1])} project-hours.` +
    (second === undefined ? '' : ` Next: ${second[0]}, ${hours(second[1])} project-hours.`)
  );
}
