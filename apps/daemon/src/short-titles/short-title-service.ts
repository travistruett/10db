import { EventType, type ProjectId, type TaskId } from '@10db/contracts';
import { listUnnamedTasks, setShortTitles, type UnnamedTask } from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { EventBus, StateStore } from '../events';
import type { Logger } from '../log';
import { readShortTitles, shortTitlesQuestion } from './question';

/** Titles named in one question: enough that a long Icebox takes a couple of dozen, few enough to answer well. */
const TITLES_PER_QUESTION = 40;
const QUESTION_TIMEOUT_MS = 60_000;
/** A finished task keeps its card in Done for a while; older ones are only read in full. */
const FINISHED_WITHIN_MS = 14 * 24 * 60 * 60 * 1000;
/** How long a project whose account can't be asked now is left alone. */
const REST_MS = 30 * 60 * 1000;

export interface ShortTitleDeps {
  readonly state: StateStore;
  readonly bus: EventBus;
  readonly clock: Pick<Clock, 'now' | 'setTimeout'>;
  readonly log: Logger;
  /**
   * One question on the project's own account, or null when that account can't be asked now (unready, paused or
   * over its cap). Rejects on a timeout or a failed start.
   */
  readonly ask: (
    projectId: ProjectId,
    question: string,
    opts: { readonly signal: AbortSignal; readonly timeoutMs: number },
  ) => Promise<string | null>;
}

export interface ShortTitleService {
  /** Names the tasks that have a long title and no short one; tasks made or renamed later are named as they come. */
  start(): void;
  /** Stops listening and cuts the question in flight short. */
  stop(): void;
}

/**
 * Gives every task with a long title a few words for its card, asked of the project's own account in batches, one
 * question at a time. It is a nicety: a task with no short title shows its own, so a failure is logged and left.
 */
export function createShortTitleService(deps: ShortTitleDeps): ShortTitleService {
  const controller = new AbortController();
  /** When each project that couldn't be asked may be asked again. */
  const resting = new Map<ProjectId, number>();
  /** The titles asked about and answered with no usable name: asking again would only cost another question. */
  const tried = new Map<TaskId, string>();
  const timers = new Set<Timer>();
  let running = false;
  let again = false;

  function due(): UnnamedTask[] {
    const now = deps.clock.now().getTime();
    return listUnnamedTasks(deps.state.db, new Date(now - FINISHED_WITHIN_MS).toISOString()).filter(
      (t) => tried.get(t.id) !== t.title && (resting.get(t.projectId) ?? 0) <= now,
    );
  }

  async function nameBatch(projectId: ProjectId, batch: readonly UnnamedTask[]): Promise<void> {
    const rest = (): void => {
      resting.set(projectId, deps.clock.now().getTime() + REST_MS);
    };
    let reply: string | null;
    try {
      reply = await deps.ask(projectId, shortTitlesQuestion(batch.map((t) => t.title)), {
        signal: controller.signal,
        timeoutMs: QUESTION_TIMEOUT_MS,
      });
    } catch (error) {
      if (!controller.signal.aborted)
        deps.log.warn({ err: error, projectId }, 'could not ask for short titles');
      rest();
      return;
    }
    if (controller.signal.aborted) return;
    if (reply === null) {
      rest();
      // Being turned away costs nothing, and nothing else may happen on a quiet board, so the end of the rest
      // tries again. A question that failed waits for the next task instead, so it is never asked in a loop.
      const timer = deps.clock.setTimeout(() => {
        timers.delete(timer);
        wake();
      }, REST_MS);
      timers.add(timer);
      return;
    }
    const names = readShortTitles(reply, batch.length);
    for (const task of batch) tried.set(task.id, task.title);
    const named = batch.flatMap((task, i) => {
      const name = names.get(i);
      return name === undefined ? [] : [{ id: task.id, title: task.title, name }];
    });
    const written = deps.state.write((ctx) => setShortTitles(ctx, projectId, named));
    deps.log.info({ projectId, asked: batch.length, named: written.length }, 'named tasks');
  }

  async function run(): Promise<void> {
    while (!controller.signal.aborted) {
      const waiting = due();
      const [first] = waiting;
      if (first === undefined) return;
      await nameBatch(
        first.projectId,
        waiting.filter((t) => t.projectId === first.projectId).slice(0, TITLES_PER_QUESTION),
      );
    }
  }

  function wake(): void {
    if (controller.signal.aborted) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    void run()
      .catch((error: unknown) => {
        deps.log.error({ err: error }, 'could not name tasks');
      })
      .finally(() => {
        running = false;
        if (!again) return;
        again = false;
        wake();
      });
  }

  const unsubscribe = deps.bus.subscribe((event) => {
    if (event.type === EventType.TaskCreated) wake();
    // Only an edit that names a title can leave a task without a short one.
    else if (event.type === EventType.TaskChanged && event.data['title'] !== undefined) wake();
  });

  return {
    start: wake,
    stop() {
      unsubscribe();
      controller.abort();
      for (const timer of timers) timer.cancel();
    },
  };
}
