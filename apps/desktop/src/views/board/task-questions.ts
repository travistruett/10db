import { CardLineKind } from './card-line';
import { SUGGEST_CRITERIA } from './criteria-to-suggest';

/** What the suggested questions go by: the task's headline, and what of the task changes what is worth asking. */
export interface QuestionInput {
  readonly kind: CardLineKind;
  /** The task is finished, whatever its headline says of how. */
  readonly done: boolean;
  /** It waits on an answer from the builder, with options to pick from. */
  readonly question: boolean;
  /** A review stopped it, with problems it named. */
  readonly problems: boolean;
  /** Other tasks hold it up. */
  readonly waitsOnTasks: boolean;
  /** It says what must be true when it is done. */
  readonly criteria: boolean;
}

/** The two or three questions the builder most likely has about a task as it stands now, likeliest first. */
export function taskQuestions(input: QuestionInput): readonly string[] {
  if (input.done) return ['What did this change?', 'Is anything left to do?'];
  switch (input.kind) {
    case CardLineKind.Asks:
      return input.question
        ? ['Which would you pick, and why?', 'What happens if I wait?']
        : ['What do you need from me?', 'What happens if I wait?'];
    case CardLineKind.Problem:
      return input.problems
        ? ['Is this a real problem?', 'What if I ship it anyway?', 'What’s left to do?']
        : ['What went wrong?', 'What should I do next?', 'What’s left to do?'];
    case CardLineKind.Running:
      return ['What is it doing right now?', 'Anything I should look at?'];
    case CardLineKind.Paused:
      return ['Why did it pause?', 'What is done so far?'];
    case CardLineKind.PullRequest:
    case CardLineKind.Passed:
      return ['What should I look at first?', 'What could this break?', 'Is it safe to merge?'];
    case CardLineKind.Waits: {
      const said = input.criteria ? 'What did I forget to ask for?' : SUGGEST_CRITERIA;
      return input.waitsOnTasks
        ? ['What is it waiting for?', 'Could it start now?', said]
        : [said, 'What will I see when it’s done?', 'Is anything unclear in it?'];
    }
  }
}
