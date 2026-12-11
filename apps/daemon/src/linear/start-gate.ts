import { AutoStartHold, EventType, type TaskDto, type TaskId } from '@10db/contracts';
import { getAppSetting, listAppSettings, setAppSetting, type DbReader } from '@10db/db';
import { z } from 'zod';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';

// Auto-start reads a task's own Linear issue before it takes the task: an issue whose next step is to plan first,
// or that open issues block, is passed over. The verdict is kept in the app setting `linear-start.<task>` for an
// hour; a task with none, a stale one or one for another issue gets one background check, and until it answers
// the project's pick waits. The builder's Start never asks.

/** How long a start check's verdict stands. */
export const START_CHECK_FRESH_MS = 60 * 60_000;

const SETTING_PREFIX = 'linear-start.';

const startKey = (taskId: TaskId): string => `${SETTING_PREFIX}${taskId}`;

const Verdict = z.strictObject({
  checkedAt: z.iso.datetime(),
  /** The issue key the verdict is for: a task linked to another issue is checked again. */
  issue: z.string(),
  hold: AutoStartHold.nullable(),
});
type Verdict = z.infer<typeof Verdict>;

/** What Auto-start may do with a task, by its Linear issue. */
export const StartGateAnswer = {
  /** Nothing in Linear holds it. */
  Clear: 'clear',
  /** Its issue is being read; the project's pick waits for the answer. */
  Checking: 'checking',
  /** Its issue holds it: Auto-start passes over it. */
  Held: 'held',
} as const;
export type StartGateAnswer = (typeof StartGateAnswer)[keyof typeof StartGateAnswer];

export interface LinearStartGate {
  /** Whether Auto-start may take the task now. Starts a check when its verdict is missing or stale. */
  answer(task: TaskDto): StartGateAnswer;
}

export interface LinearStartGateDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Reads the task's linked issue; null when nothing holds it or it can't be read. Never throws. */
  readonly check: (taskId: TaskId) => Promise<AutoStartHold | null>;
}

function verdictOf(db: DbReader, taskId: TaskId): Verdict | null {
  const parsed = Verdict.safeParse(getAppSetting(db, startKey(taskId)));
  return parsed.success ? parsed.data : null;
}

/** The last verdict that holds each task, for the Board's line; a verdict for an issue no longer linked is left out. */
export function linearStartHolds(
  db: DbReader,
  tasks: readonly Pick<TaskDto, 'id' | 'external'>[],
): Map<TaskId, AutoStartHold> {
  const verdicts = new Map<string, Verdict>();
  for (const { key, value } of listAppSettings(db, SETTING_PREFIX)) {
    const parsed = Verdict.safeParse(value);
    if (parsed.success) verdicts.set(key, parsed.data);
  }
  const holds = new Map<TaskId, AutoStartHold>();
  for (const task of tasks) {
    const verdict = verdicts.get(startKey(task.id));
    if (task.external?.kind !== 'linear' || verdict?.hold == null) continue;
    if (verdict.issue === task.external.id) holds.set(task.id, verdict.hold);
  }
  return holds;
}

export function createLinearStartGate(deps: LinearStartGateDeps): LinearStartGate {
  const inFlight = new Set<TaskId>();

  function check(taskId: TaskId, issue: string): void {
    inFlight.add(taskId);
    deps
      .check(taskId)
      .then((hold) => {
        deps.state.write((ctx) => {
          setAppSetting(ctx, startKey(taskId), {
            checkedAt: deps.clock.now().toISOString(),
            issue,
            hold,
          });
          ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: taskId });
        });
      })
      .catch((error: unknown) => {
        deps.logger.warn(
          { taskId, err: error instanceof Error ? error.message : String(error) },
          'the Linear start check could not be kept',
        );
      })
      .finally(() => {
        inFlight.delete(taskId);
      });
  }

  return {
    answer(task) {
      const link = task.external;
      if (link?.kind !== 'linear') return StartGateAnswer.Clear;
      const verdict = verdictOf(deps.state.db, task.id);
      const fresh =
        verdict !== null &&
        verdict.issue === link.id &&
        deps.clock.now().getTime() - Date.parse(verdict.checkedAt) < START_CHECK_FRESH_MS;
      if (fresh) return verdict.hold === null ? StartGateAnswer.Clear : StartGateAnswer.Held;
      if (!inFlight.has(task.id)) check(task.id, link.id);
      return StartGateAnswer.Checking;
    },
  };
}
