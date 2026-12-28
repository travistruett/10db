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
/** The shortest word a longer one asked for may stand on ("sessions" finds "session"). */
const STEM_MIN = 4;

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');
}

const holds = (words: readonly string[], asked: string): boolean =>
  words.some(
    (word) => word.startsWith(asked) || (word.length >= STEM_MIN && asked.startsWith(word)),
  );

/**
 * The tasks that hold any word of `q`, best match first: a word few tasks hold counts for more than one most do,
 * and a word in the title for more than one in the text. Equal matches keep the order they came in.
 */
function matching(tasks: readonly ListedTask[], q: string): readonly ListedTask[] {
  const asked = [...new Set(wordsOf(q))];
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
