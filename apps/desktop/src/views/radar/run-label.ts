import type { ResearchRunDto } from '@10db/contracts';
import { runName } from './run-words';

/** A run's name: the report's own, else the topic's when a topic made it, else the one its input gives. */
export function runLabel(
  run: Pick<ResearchRunDto, 'topicId' | 'input' | 'name'>,
  topicNames: ReadonlyMap<string, string>,
): string {
  if (run.name !== null && run.name !== '') return run.name;
  const topic = run.topicId === null ? undefined : topicNames.get(run.topicId);
  return topic ?? runName(run.input);
}
