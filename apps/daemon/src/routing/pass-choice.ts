import type { Effort, ModelProfileDto } from '@10db/contracts';
import type { ChooseTask } from './choose-model';
import { offeredModels } from './offered';

/** The model and effort the builder picked when they opened a pass; null leaves each task's own. */
export interface PassChoice {
  readonly model: string | null;
  readonly effort: Effort | null;
}

/**
 * The task as a pass runs it: what the builder picked for the pass replaces the task's own model setting
 * and effort, so `chooseModel` treats it as the builder's choice. A picked model the account no longer
 * offers is left out, and the task's Build cell chooses: an open pass is never left with nothing to run.
 */
export function withPassChoice<T extends ChooseTask>(
  task: T,
  choice: PassChoice,
  profiles: readonly ModelProfileDto[],
): T {
  const model = offeredModels(profiles).some((o) => o.model === choice.model) ? choice.model : null;
  return {
    ...task,
    ...(model === null ? {} : { modelSetting: { kind: 'model' as const, model } }),
    ...(choice.effort === null ? {} : { effortPin: choice.effort }),
  };
}
