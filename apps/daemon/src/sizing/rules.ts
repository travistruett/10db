import { TaskKindSource, type KindDto, type TaskKind } from '@10db/contracts';
import { PINNED_KIND_SOURCES } from '@10db/db';

/**
 * What the rules settle for a task. In order:
 *
 * - the kinds the builder or an agent gave stay;
 * - each kind whose `impliedBy` names one of the task's areas is added from the rules, unless the builder
 *   took it off; a rules kind no longer implied is gone;
 * - the judge's kinds (`judged`, when given) follow, never one already held, taken off or unknown. A judge
 *   kind the task holds from an earlier sizing is dropped when no answer is given: it was for older text.
 */
export function sizeByRules(input: {
  readonly task: {
    readonly areas: readonly string[];
    readonly kinds: readonly TaskKind[];
    readonly kindsOff: readonly string[];
  };
  readonly kinds: readonly Pick<KindDto, 'key' | 'impliedBy'>[];
  readonly judged?: readonly TaskKind[];
}): readonly TaskKind[] {
  const { task } = input;
  const result: TaskKind[] = task.kinds.filter((k) => PINNED_KIND_SOURCES.includes(k.source));
  const off = new Set(task.kindsOff);
  const holds = (key: string): boolean => result.some((k) => k.key === key);

  for (const kind of input.kinds) {
    if (off.has(kind.key) || holds(kind.key)) continue;
    if (kind.impliedBy.some((name) => task.areas.includes(name)))
      result.push({ key: kind.key, source: TaskKindSource.Rules });
  }
  for (const judged of input.judged ?? []) {
    if (off.has(judged.key) || holds(judged.key)) continue;
    if (!input.kinds.some((k) => k.key === judged.key)) continue;
    result.push({ key: judged.key, source: TaskKindSource.Judge });
  }
  return result;
}
