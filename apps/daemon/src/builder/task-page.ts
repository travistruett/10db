import type { TaskDto } from '@10db/contracts';

/** What a page of the task list reads of a task: its row, and the words a search matches. */
export type ListedTask = Pick<
  TaskDto,
  | 'id'
  | 'title'
  | 'why'
  | 'description'
  | 'acceptanceCriteria'
  | 'areas'
  | 'dependsOn'
  | 'boardStatus'
>;

interface TaskPage {
  /** How many tasks match, on every page. */
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly tasks: readonly Pick<TaskDto, 'id' | 'title' | 'boardStatus' | 'areas' | 'dependsOn'>[];
}

const TITLE_WEIGHT = 3;
/** The shortest word another may start with and still match ("sessions" finds "session", "in" not "inbox"). */
const STEM_MIN = 4;
/** Words that say nothing of what is looked for: nearly every task holds them. */
const FILLER: ReadonlySet<string> = new Set(
  'a an and are as at be by for from in is it its of on or that the this to when with'.split(' '),
);

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');
}

const holds = (words: readonly string[], asked: string): boolean =>
  words.some(
    (word) =>
      word === asked ||
      (asked.length >= STEM_MIN && word.startsWith(asked)) ||
      (word.length >= STEM_MIN && asked.startsWith(word)),
  );

/**
 * The tasks that hold any word of `q`, best match first: a word few tasks hold counts for more than one most do,
 * and a word in the title for more than one in the text. Equal matches keep the order they came in.
 */
function matching(tasks: readonly ListedTask[], q: string): readonly ListedTask[] {
  const words = [...new Set(wordsOf(q))];
  const telling = words.filter((word) => !FILLER.has(word));
  const asked = telling.length === 0 ? words : telling;
  if (asked.length === 0) return tasks;
  const found = tasks.map((task) => {
    const title = wordsOf(task.title);
    const text = wordsOf([task.why, task.description, ...task.acceptanceCriteria].join(' '));
    return {
      task,
      weights: asked.map((word): number =>
        holds(title, word) ? TITLE_WEIGHT : holds(text, word) ? 1 : 0,
      ),
    };
  });
  const rarity = asked.map((_, at) => {
    const holding = found.filter(({ weights }) => (weights[at] ?? 0) > 0).length;
    return holding === 0 ? 0 : Math.log(1 + tasks.length / holding);
  });
  return found
    .map(({ task, weights }) => ({
      task,
      score: weights.reduce((sum, weight, at) => sum + weight * (rarity[at] ?? 0), 0),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ task }) => task);
}

/** One page of short rows: a project's tasks in full are more than an agent's tool result holds. */
export function pageOfTasks(
  tasks: readonly ListedTask[],
  query: { readonly q?: string | undefined; readonly page: number; readonly pageSize: number },
): TaskPage {
  const { q, page, pageSize } = query;
  const found = q === undefined ? tasks : matching(tasks, q);
  return {
    total: found.length,
    page,
    pageSize,
    tasks: found
      .slice((page - 1) * pageSize, page * pageSize)
      .map(({ id, title, boardStatus, areas, dependsOn }) => ({
        id,
        title,
        boardStatus,
        areas,
        dependsOn,
      })),
  };
}
