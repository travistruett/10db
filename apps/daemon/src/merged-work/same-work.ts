/**
 * Asks, before 10db starts a task by itself, whether a pull request merged since the task was filed
 * already did its work. A declared line settles it (`task-line.ts`); otherwise the judge reads the
 * likeliest merged pull requests. A yes holds the task and names the pull request on it. The builder's
 * Start never asks, and a check that can't be made lets the task start.
 */
import {
  JudgeBudget,
  JudgeDecision,
  JudgeOutcome,
  TaskStatus,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { getProject, getTask, readAppSetting, setAppSetting, setMaybeDoneBy } from '@10db/db';
import { z } from 'zod';
import type { Clock } from '../clock';
import type { MergedPullRequest } from '../github';
import { postNotice } from '../inbox';
import { fenced, type Judge, type NoulQuestion } from '../judge';
import { StartGateAnswer } from '../linear';
import { wordOverlap } from '../mcp';
import { appliedPullRequests } from './mark-done';
import { mergedPullsOf, mergedSince } from './merged-pulls';
import { markDeclared, type SweepDeps } from './sweep';

/** How long a check that found nothing stands; after it, GitHub is read again. */
const CLEAR_FOR_MS = 5 * 60_000;
/** How many of the merged pull requests that share the most words with the task the judge is shown. */
const JUDGED_PULLS = 10;
/** How much of each text the judge is shown, so a long body can't make the request unbounded. */
const JUDGED_TEXT = 1200;
const NONE = 'none';

/** The pull requests the judge has said did not do a task's work, so none is asked about twice. */
const notItKey = (taskId: TaskId): string => `same-work-not.${taskId}`;
const NotIt = z.array(z.string());

export interface SameWorkGate {
  /** Whether 10db may start the task now. Starts a check when it has no recent one. */
  answer(task: TaskDto): StartGateAnswer;
  /** Runs `start` at once when the task is clear, after its check when one is needed, and never when held. */
  whenClear(task: TaskDto, start: () => void): void;
  /** Ends the checks under way, so nothing is written after it. */
  stop(): Promise<void>;
}

export interface SameWorkGateDeps extends SweepDeps {
  readonly judge: Pick<Judge, 'off' | 'ready' | 'assess'>;
  readonly clock: Clock;
  /** Asks for another scheduler pass once a check has its answer. */
  readonly wake: () => void;
}

const question = (id: string): NoulQuestion => ({
  instructions: `Did the merged pull request in \`${id}\` already do the work the task in \`task\` asks for?`,
  criteria: {
    true: 'It did what the task asks, so building the task now would do the same work again.',
    false:
      'It did only part of it, only prepares or mentions it, or did different work, so the task still needs building.',
  },
});

export function createSameWorkGate(deps: SameWorkGateDeps): SameWorkGate {
  const { state, logger } = deps.ctx;
  const { db } = state;
  const inFlight = new Map<TaskId, Promise<void>>();
  const clearedAt = new Map<TaskId, number>();
  const stopping = new AbortController();

  /** The merged pull requests still worth asking about, the likeliest first. */
  function candidatesFor(task: TaskDto, pulls: readonly MergedPullRequest[]): MergedPullRequest[] {
    const answered = new Set([
      ...appliedPullRequests(db, task.id),
      ...readAppSetting(db, notItKey(task.id), NotIt, []),
      // The builder started it anyway, which says this one did not do it.
      ...(task.workstreamId !== null && task.maybeDoneBy ? [task.maybeDoneBy.url] : []),
    ]);
    const text = `${task.title}\n${task.description}`;
    return pulls
      .filter((pr) => mergedSince(pr, task) && !answered.has(pr.url))
      .map((pr) => ({ pr, score: wordOverlap(text, `${pr.title}\n${pr.body}`) }))
      .filter((scored) => scored.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, JUDGED_PULLS)
      .map((scored) => scored.pr);
  }

  /** Asks the judge about the candidates, and holds the task on the one it says did the work. */
  async function judge(task: TaskDto, pulls: readonly MergedPullRequest[]): Promise<void> {
    const { projectId } = task;
    if (pulls.length === 0) return;
    if (!(await deps.judge.ready(JudgeDecision.AlreadyMerged, { projectId }))) return;
    const listed = pulls.map((pr, i) => ({ id: `pull_${String(i + 1)}`, pr }));
    const asked = [
      `${task.title}\n${task.description}`,
      ...task.acceptanceCriteria.map((c) => `- ${c}`),
    ].join('\n');
    const best = (probabilities: Readonly<Record<string, number>>) =>
      listed
        .map((entry) => ({ ...entry, p: probabilities[entry.id] ?? 0 }))
        .sort((a, b) => b.p - a.p)[0];
    const answer = await deps.judge.assess({
      decision: JudgeDecision.AlreadyMerged,
      // A builder's, an agent's or a contributor's words are data, fenced so they can't pose as the question.
      state: {
        task: fenced(asked.slice(0, JUDGED_TEXT)),
        ...Object.fromEntries(
          listed.map(({ id, pr }) => [id, fenced(`${pr.title}\n${pr.body}`.slice(0, JUDGED_TEXT))]),
        ),
      },
      questions: Object.fromEntries(listed.map(({ id }) => [id, question(id)])),
      read: (probabilities, floor) => {
        const top = best(probabilities);
        const p = top?.p ?? 0;
        if (top !== undefined && p >= floor)
          return { answer: top.id, confidence: p, outcome: JudgeOutcome.Acted };
        const outcome = 1 - p >= floor ? JudgeOutcome.Acted : JudgeOutcome.BelowFloor;
        return { answer: NONE, confidence: 1 - p, outcome };
      },
      budget: JudgeBudget.Unattended,
      projectId,
      taskId: task.id,
      signal: stopping.signal,
    });
    if (answer.kind !== 'answered' || stopping.signal.aborted) return;
    const top = best(answer.probabilities);
    const did = top !== undefined && top.p >= answer.floor ? top.pr : null;
    state.write((ctx) => {
      const no = listed
        .filter(({ id }) => (answer.probabilities[id] ?? 0) < answer.floor)
        .map(({ pr }) => pr.url);
      setAppSetting(ctx, notItKey(task.id), [
        ...readAppSetting(ctx.tx, notItKey(task.id), NotIt, []),
        ...no,
      ]);
      const now = getTask(ctx.tx, task.id);
      // Started, finished or removed while the model was asked: there is nothing to hold.
      if (did === null || now.status !== TaskStatus.Open || now.workstreamId !== task.workstreamId)
        return;
      setMaybeDoneBy(ctx, task.id, { url: did.url, title: did.title });
      postNotice(ctx, {
        projectId,
        taskId: task.id,
        key: `maybe-done-by:${task.id}:${did.url}`,
        tone: 'info',
        line: `"${now.title}" was not started: ${did.url} may have done it already`,
        body: `The merged pull request "${did.title}" (${did.url}) appears to have done this task's work, so 10db did not start it. If it did, mark the task done with that pull request. If not, press Start.`,
      });
    });
  }

  async function check(task: TaskDto): Promise<void> {
    const project = getProject(db, task.projectId);
    const pulls = await mergedPullsOf(deps.ctx, project, stopping.signal);
    if (stopping.signal.aborted) return;
    // What a merged body declares is settled now, not at the next round of the watch.
    await markDeclared(deps, [task], pulls);
    const now = getTask(db, task.id);
    if (now.status !== TaskStatus.Open) return;
    await judge(now, candidatesFor(now, pulls));
  }

  function run(task: TaskDto): void {
    const done = check(task)
      .catch((error: unknown) => {
        logger.warn(
          { taskId: task.id, err: error instanceof Error ? error.message : String(error) },
          'could not check for merged work before a start',
        );
      })
      .then(() => {
        clearedAt.set(task.id, deps.clock.now().getTime());
        inFlight.delete(task.id);
        if (!stopping.signal.aborted) deps.wake();
      });
    inFlight.set(task.id, done);
  }

  function answer(task: TaskDto): StartGateAnswer {
    if (task.status !== TaskStatus.Open) return StartGateAnswer.Held;
    // A run means the builder, or a start before the check, has already taken it.
    if (task.maybeDoneBy !== undefined && task.workstreamId === null) return StartGateAnswer.Held;
    if (deps.judge.off) return StartGateAnswer.Clear;
    if (inFlight.has(task.id)) return StartGateAnswer.Checking;
    const at = clearedAt.get(task.id);
    if (at !== undefined && deps.clock.now().getTime() - at < CLEAR_FOR_MS)
      return StartGateAnswer.Clear;
    run(task);
    return StartGateAnswer.Checking;
  }

  return {
    answer,
    whenClear(task, start) {
      const first = answer(task);
      if (first === StartGateAnswer.Clear) start();
      if (first !== StartGateAnswer.Checking) return;
      void inFlight.get(task.id)?.then(() => {
        if (stopping.signal.aborted) return;
        const now = getTask(db, task.id);
        // Someone else started it while it was checked.
        if (now.workstreamId !== task.workstreamId) return;
        if (answer(now) === StartGateAnswer.Clear) start();
      });
    },
    async stop() {
      stopping.abort();
      await Promise.all(inFlight.values());
    },
  };
}
