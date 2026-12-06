import type { ProjectId, TaskId } from '@10db/contracts';
import type { SkipRecorder } from './skip-recorder';

// A lane nobody watches never waits on a question: ask_human records what it assumed, or tells it to
// hold, and Claude's own AskUserQuestion is answered with a pointer to ask_human.

/** A lane nobody watches, as its question tools see it. */
export interface AwayLane {
  readonly skips: SkipRecorder;
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  /** The step can't do its job without a call that was skipped: it ends failed when the turn ends. */
  block(reason: string): void;
}
