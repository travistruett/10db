import {
  type AutoStartHold,
  BoardStatus,
  DependencyHold,
  TaskStatus,
  WorkspaceMode,
  type TaskDto,
  type UnmetDependency,
} from '@10db/contracts';

/** What a Ready card says when Auto-start leaves its task for the builder's Start. */
export const AUTO_START_SKIPS_LINE = "Auto-start won't start it in Your folder";

/** What Auto-start says of a task that never says what done means, which it leaves for the builder's Start. */
const NO_CRITERIA_LINE = 'Auto-start skips it: it has no acceptance criteria yet';

/** What Auto-start says of each hold; a hold that has ended can't clear by itself. */
const HOLD_LINES: Record<DependencyHold, { ended: boolean; line: (title: string) => string }> = {
  [DependencyHold.Unfinished]: {
    ended: false,
    line: (title) => `Auto-start waits for “${title}” to finish`,
  },
  [DependencyHold.Unlanded]: {
    ended: false,
    line: (title) => `Auto-start waits for “${title}” to land`,
  },
  [DependencyHold.Cancelled]: {
    ended: true,
    line: (title) => `Auto-start skips it: “${title}” was cancelled`,
  },
  [DependencyHold.Failed]: {
    ended: true,
    line: (title) => `Auto-start skips it: “${title}” failed`,
  },
  [DependencyHold.Unmerged]: {
    ended: true,
    line: (title) => `Auto-start skips it: “${title}” was not merged`,
  },
};

/** One line for the prerequisites, naming one that has ended before one that is on its way. */
function dependencyLine(unmet: readonly UnmetDependency[]): string | null {
  const first = unmet.find((dependency) => HOLD_LINES[dependency.hold].ended) ?? unmet[0];
  if (first === undefined) return null;
  const line = HOLD_LINES[first.hold].line(first.title);
  return unmet.length === 1 ? line : `${line}, and ${String(unmet.length - 1)} more`;
}

/** One line for what its Linear issue says: plan first, blocked by open issues, or both. */
function linearLine(hold: AutoStartHold): string | null {
  const reasons = [
    ...(hold.planFirst ? ['its Linear issue says to plan first'] : []),
    ...(hold.blockedBy.length > 0
      ? [`it is blocked in Linear by ${hold.blockedBy.join(', ')}`]
      : []),
  ];
  return reasons.length === 0 ? null : `Auto-start skips it: ${reasons.join(', and ')}`;
}

/**
 * Why Auto-start, switched on, passes over a task that has never run and sits in no column or pass: a
 * Ready one set to Your folder, one waiting on a prerequisite, one that still owes its acceptance criteria, or one
 * its Linear issue holds back. Null when it has nothing to say.
 */
export function autoStartLine(autoStart: boolean, task: TaskDto): string | null {
  const untouched =
    task.status === TaskStatus.Open &&
    task.boardColumnId === null &&
    task.workstreamId === null &&
    (task.passId ?? null) === null;
  if (!autoStart || !untouched) return null;
  if (task.workspaceMode === WorkspaceMode.Shared)
    return task.boardStatus === BoardStatus.Ready ? AUTO_START_SKIPS_LINE : null;
  const dependency =
    task.boardStatus === BoardStatus.Backlog ? dependencyLine(task.unmetDependencies ?? []) : null;
  if (dependency !== null) return dependency;
  if (task.criteriaOwed === true) return NO_CRITERIA_LINE;
  return task.autoStartHold === undefined ? null : linearLine(task.autoStartHold);
}

/** The mark of a run that Auto-start's lane pull started, as the Board and the Factory say it. */
export const AUTO_STARTED_LABEL = 'Auto-started';

/** What the mark stands for: who started the task and the setting that allowed it. */
export const AUTO_STARTED_LINE =
  "Started by the lane pull, allowed by this project's Auto-start setting.";
