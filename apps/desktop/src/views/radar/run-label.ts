import type { ResearchRunDto } from '@10db/contracts';
import { runName } from './run-words';

/** A run's name: the topic's when a topic made it, else the one its input gives. */
export function runLabel(
  run: Pick<ResearchRunDto, 'topicId' | 'input'>,
  topicNames: ReadonlyMap<string, string>,
): string {
  const topic = run.topicId === null ? undefined : topicNames.get(run.topicId);
  return topic ?? runName(run.input);
}
