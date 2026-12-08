import type { ShapeAttachmentDto, ShapeAttachmentId, ShapeId, ShapeViewDto } from '@10db/contracts';
import type { MockupSource } from './attachment-view';
import { attachmentsOf, isMockup } from './row-attachments';

// The plan's mock-ups as one list: the newest version of each task's (or goal's) mock-up, goal by goal and
// task by task, then the loose tasks. A pure reading of the view.

export interface MockupCard {
  readonly id: ShapeAttachmentId;
  readonly key: string;
  /** The task's (or goal's) title. */
  readonly title: string;
  readonly source: MockupSource;
  /** Whether any version of this mock-up is the approved design target. */
  readonly approved: boolean;
  /** "from board.png", or "Drawn by the agent · v2". */
  readonly sourceLine: string;
}

function sourceOf(shapeId: ShapeId, a: ShapeAttachmentDto): MockupSource | null {
  switch (a.attachment.kind) {
    case 'mockup':
      return { kind: 'html', html: a.attachment.html };
    case 'image':
      return { kind: 'image', shapeId, attachmentId: a.id };
    case 'mermaid':
    case 'chart':
      return null;
  }
}

/** Every mock-up of the plan, newest version per key, in goal order then task order. */
export function mockupCards(view: ShapeViewDto): MockupCard[] {
  const seen = new Set<string>();
  const cards: MockupCard[] = [];
  const add = (key: string, title: string, found: readonly ShapeAttachmentDto[]): void => {
    const versions = found.filter((a) => isMockup(a) && !seen.has(a.id));
    for (const a of versions) seen.add(a.id);
    // The card shows the design target when there is one, else the newest version.
    const newest = versions.findLast((a) => a.approved) ?? versions.at(-1);
    if (newest === undefined) return;
    const source = sourceOf(view.shape.id, newest);
    if (source === null) return;
    const drawn = versions
      .slice(0, versions.indexOf(newest) + 1)
      .filter((a) => a.attachment.kind === 'mockup').length;
    const picture = newest.attachment;
    const fileName =
      picture.kind === 'image' ? view.files.find((f) => f.id === picture.fileId)?.name : undefined;
    cards.push({
      id: newest.id,
      key,
      title,
      source,
      approved: newest.approved,
      sourceLine:
        picture.kind === 'image'
          ? `from ${fileName ?? 'a dropped file'}`
          : `Drawn by the agent${drawn > 1 ? ` · v${String(drawn)}` : ''}`,
    });
  };
  for (const row of view.proposals) {
    if (row.kind === 'goal') {
      add(row.key, row.body.title, attachmentsOf(row, view.attachments));
      for (const task of row.body.tasks)
        add(task.key, task.title, attachmentsOf(row, view.attachments, task));
    } else if (row.kind === 'task')
      add(row.key, row.body.title, attachmentsOf(row, view.attachments));
  }
  return cards;
}
