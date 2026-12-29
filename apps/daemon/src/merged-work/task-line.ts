/**
 * Which tasks a pull request's body says it does. Marking a task Done stops its run, so only a line
 * that declares it counts: `10db task: <id>` or `Closes|Fixes|Resolves <id>`, with nothing else on
 * the line but more ids. A task merely mentioned, quoted, commented out or shown in a code block is
 * not named.
 */
import { TaskId } from '@10db/contracts';

/** Four spaces or a tab before it make a line a code block in Markdown. */
const DECLARATION =
  /^ {0,3}(?:[-*]\s+)?`?(?:10db task:|(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?):?\s)(.*)$/i;
const SEPARATORS = /(?:[\s,`.]|\band\b)+/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

export function tasksNamedBy(body: string): TaskId[] {
  const named = new Set<TaskId>();
  let fence: string | null = null;
  for (const line of body.replace(COMMENT, '').split(/\r?\n/)) {
    const marker = FENCE.exec(line)?.[1];
    if (marker !== undefined) {
      if (fence === null) fence = marker;
      // Only as many of the same mark, or more, close a fence; a shorter one inside it is its text.
      else if (marker.startsWith(fence)) fence = null;
      continue;
    }
    const declared = fence === null ? DECLARATION.exec(line)?.[1] : undefined;
    if (declared === undefined) continue;
    const words = declared.split(SEPARATORS).filter((word) => word !== '');
    const ids = words.flatMap((word) => {
      const id = TaskId.safeParse(word);
      return id.success ? [id.data] : [];
    });
    if (ids.length === words.length) for (const id of ids) named.add(id);
  }
  return [...named];
}
