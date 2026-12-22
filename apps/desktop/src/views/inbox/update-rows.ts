import { UpdateKind, type ProjectId, type UpdateDto } from '@10db/contracts';
import { assumedQuestionsTitle, assumptionOf } from './assumption';

const count = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** An update's title, on its row and over its content. */
export function updateTitle(update: UpdateDto): string {
  switch (update.kind) {
    case UpdateKind.Watchpoint:
      return `${update.watchpoint.label} · ${count(update.taskCount, 'task', 'tasks')}`;
    case UpdateKind.Radar:
      return update.name;
    case UpdateKind.WentAhead:
      return assumedQuestionsTitle(update.questions.length);
  }
}

/** What a row says under its title, and whether a reviewer's warning is what it says. */
export interface UpdateLine {
  readonly text: string;
  readonly warns: boolean;
}

/** A warning not yet read leads its row, over newer changes nobody worried about. */
export function updateLine(update: UpdateDto): UpdateLine {
  switch (update.kind) {
    case UpdateKind.Watchpoint: {
      const warned = update.tasks.find((t) => t.unread && t.concern !== null);
      return warned === undefined
        ? { text: `Latest: ${update.tasks[0]?.title ?? ''}`, warns: false }
        : { text: `A reviewer has a concern: ${warned.title}`, warns: true };
    }
    case UpdateKind.Radar: {
      const parts = [
        update.act === 0 ? null : `${String(update.act)} to act on`,
        update.try === 0 ? null : `${String(update.try)} to try`,
        update.watch === 0 ? null : `${String(update.watch)} to watch`,
      ].filter((part) => part !== null);
      return { text: `Radar · ${parts.join(', ')}`, warns: false };
    }
    case UpdateKind.WentAhead: {
      const [first] = update.questions;
      return { text: first === undefined ? '' : assumptionOf(first).question, warns: false };
    }
  }
}

/** The words a search of the updates reads. */
function wordsOf(update: UpdateDto): string[] {
  const own = [updateTitle(update), updateLine(update).text];
  switch (update.kind) {
    case UpdateKind.Watchpoint:
      return [
        ...own,
        ...update.tasks.flatMap((t) => [t.title, t.concern ?? '', ...t.files.map((f) => f.path)]),
      ];
    case UpdateKind.Radar:
      return own;
    case UpdateKind.WentAhead:
      return [...own, ...update.questions.flatMap((q) => [q.title, q.body])];
  }
}

/** The updates a search and a project keep; the whole list is here, so nothing is asked of the daemon. */
export function filterUpdates(
  updates: readonly UpdateDto[],
  filter: { readonly q?: string | undefined; readonly project?: ProjectId | undefined },
): UpdateDto[] {
  const q = filter.q?.trim().toLowerCase() ?? '';
  return updates.filter(
    (update) =>
      (filter.project === undefined || update.projectId === filter.project) &&
      (q === '' || wordsOf(update).some((text) => text.toLowerCase().includes(q))),
  );
}
