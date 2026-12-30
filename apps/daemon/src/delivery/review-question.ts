import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectDto, WorkstreamStep } from '@10db/contracts';
import type { AgentAdapter } from '../sessions';

// How delivery asks a model to review a diff it is handed as text: with no tool, on the project's own
// account, so every account kind gets the same review.

/** How long one review may take: its diff is longer than a one-line question. */
const REVIEW_TIMEOUT_MS = 10 * 60_000;

/** How much of a diff one question holds. */
export const REVIEW_DIFF_BYTES = 400_000;

/** One question to the model, as the adapter takes it. */
type CompletionAsk = Parameters<AgentAdapter['complete']>[0];

/** What a review needs that delivery does not own: the model, and where it asks. */
export interface ReviewDeps {
  readonly adapter: Pick<AgentAdapter, 'complete'>;
  /** The launch of `model` on the project's account and harness: what the question runs as (the launcher's `session`). */
  launch(
    project: ProjectDto,
    model: string,
  ): {
    readonly model: string;
    readonly env: Readonly<Record<string, string>>;
    readonly expect: CompletionAsk['account'];
  };
  /** Where each question gets an empty folder of its own to start in. */
  readonly scratchRoot: string;
}

/** The model's answer to `question`, on the model and effort of `step`. */
export async function askReview(
  deps: ReviewDeps,
  project: ProjectDto,
  step: Pick<WorkstreamStep, 'model' | 'effort'>,
  question: { readonly prompt: string; readonly signal: AbortSignal },
): Promise<string> {
  const launch = deps.launch(project, step.model);
  const cwd = await mkdtemp(join(deps.scratchRoot, 'review-'));
  try {
    return await deps.adapter.complete({
      cwd,
      prompt: question.prompt,
      model: launch.model,
      env: launch.env,
      account: launch.expect,
      effort: step.effort,
      timeoutMs: REVIEW_TIMEOUT_MS,
      signal: question.signal,
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
