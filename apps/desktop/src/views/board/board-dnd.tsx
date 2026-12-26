import type { TaskDto, TaskId } from '@10db/contracts';
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Box, Text, VisuallyHidden } from '@mantine/core';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ATTACH_KEY_ATTRIBUTE } from '../../attach';
import { useFrameSlots } from '../../shell/frame-slots';
import styles from './board-dnd.module.css';
import { columnKeyId, type LayoutColumn } from './board-layout';
import { dragRefusal, dropTarget, type DropTarget } from './drop-rules';
import type { GoalRuns } from './goal-runs';

function SortableCard({
  task,
  refusal,
  onOpen,
  menu,
  link,
  summary,
  row,
  children,
}: {
  readonly task: TaskDto;
  readonly refusal: string | null;
  readonly onOpen: () => void;
  readonly menu: ReactNode;
  readonly link: ReactNode;
  readonly summary: string;
  /** The card is one plain row, so its menu sits level with it. */
  readonly row: boolean;
  readonly children: ReactNode;
}) {
  // dnd-kit's sortable handle is a bag of refs and listeners the compiler cannot analyze.
  'use no memo';
  const { listFirst } = useFrameSlots();
  const sortable = useSortable({ id: task.id, disabled: refusal !== null });
  const reasonId = `drag-reason-${task.id}`;
  const summaryId = `card-summary-${task.id}`;
  return (
    // The list item is the sortable node; the card inside it is the one button that drags and opens. A
    // pointer drag starts only after 4px of movement, so a click still opens. A card that can't move
    // says why through its description, which a keyboard user hears on focus, after a summary of what
    // the card shows. The card's menu and its link are siblings laid over it, not children: a
    // button can't hold another control, and their clicks and keys then never reach the card.
    <li
      ref={sortable.setNodeRef}
      className={styles['card']}
      aria-label={task.title}
      // Files dropped on the card attach to its task (the Board's `AttachTarget` reads the key).
      {...{ [ATTACH_KEY_ATTRIBUTE]: task.id }}
      style={{
        position: 'relative',
        transform: CSS.Transform.toString(sortable.transform),
        transition: sortable.transition,
        // The card in flight is drawn by the overlay; its place in the list shows as a faint slot.
        opacity: sortable.isDragging ? 0.3 : 1,
      }}
    >
      <div
        ref={sortable.setActivatorNodeRef}
        {...(refusal ? {} : sortable.attributes)}
        {...(refusal ? {} : sortable.listeners)}
        role="button"
        tabIndex={0}
        aria-label={task.title}
        aria-describedby={refusal ? `${summaryId} ${reasonId}` : summaryId}
        {...(refusal ? { title: refusal } : {})}
        onClick={onOpen}
        // A finger resting on the card picks it up, so the browser's own long-press menu stays out of the way.
        onContextMenu={(e) => {
          if (listFirst) e.preventDefault();
        }}
        // Enter opens the details; Space, the sensor's start key, picks the card up. Only a key pressed
        // on the card itself counts, and not while the card is in flight: there Enter drops it, and the
        // sensor's listener runs after this one.
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (e.target === e.currentTarget && !sortable.isDragging) onOpen();
          } else if (!refusal) sortable.listeners?.['onKeyDown']?.(e);
        }}
        style={{
          cursor: refusal ? 'pointer' : sortable.isDragging ? 'grabbing' : 'grab',
          borderRadius: 'var(--mantine-radius-md)',
        }}
      >
        {children}
      </div>
      {/* Level with the middle of the title's first line. */}
      <Box pos="absolute" top={row ? 5 : 11} right={row ? 4 : 7} className={styles['menu']}>
        {menu}
      </Box>
      <Box pos="absolute" bottom={8} left={12} right={12}>
        {link}
      </Box>
      <VisuallyHidden id={summaryId}>{summary}</VisuallyHidden>
      {refusal ? <VisuallyHidden id={reasonId}>{refusal}</VisuallyHidden> : null}
    </li>
  );
}

/** Makes the column's list a drop target, so an empty column or the space below its cards accepts a card. */
function DroppableColumn({
  column,
  children,
}: {
  readonly column: LayoutColumn;
  readonly children: (listRef: (element: HTMLElement | null) => void) => ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: `column:${columnKeyId(column.key)}` });
  return <>{children(setNodeRef)}</>;
}

export interface BoardDndProps {
  readonly layout: readonly LayoutColumn[];
  /** The cards to draw per column: each is windowed to the pages its foot has scrolled to. */
  readonly shown: (column: LayoutColumn) => readonly TaskDto[];
  /** A card was dropped on a target; the caller resolves it with the drop rules. */
  readonly onDrop: (taskId: TaskId, target: DropTarget) => void;
  /** Whether dropping the card on the target would do something, by the caller's drop rules. */
  readonly accepts: (taskId: TaskId, target: DropTarget) => boolean;
  /**
   * Renders a column; `listRef` goes on its `<ul>`, which becomes the column's drop target.
   * `targeted` is true while a dragged card is over the column and the column would take it.
   */
  readonly renderColumn: (
    column: LayoutColumn,
    cards: ReactNode,
    listRef: (element: HTMLElement | null) => void,
    targeted: boolean,
  ) => ReactNode;
  readonly renderCard: (task: TaskDto, row: boolean) => ReactNode;
  /** The card's actions menu, laid over its corner. */
  readonly renderMenu: (task: TaskDto) => ReactNode;
  /** A link laid over the card's bottom edge; null when it has none. */
  readonly renderLink: (task: TaskDto) => ReactNode;
  /** What the card shows besides its title, for a screen reader. */
  readonly summary: (task: TaskDto) => string;
  /** The column's cards are plain rows. */
  readonly rows: (column: LayoutColumn) => boolean;
  /** The runs of a column's cards that serve one goal: each is labelled, and what follows it stands apart. */
  readonly runs: (cards: readonly TaskDto[]) => GoalRuns;
  /** A card was clicked, or Enter pressed on it: open its details. */
  readonly onOpen: (task: TaskDto) => void;
}

/** One drag-and-drop context for the board; it reports each drop and the caller's drop rules decide what it does. */
export function BoardDnd({
  layout,
  shown,
  onDrop,
  accepts,
  renderColumn,
  renderCard,
  renderMenu,
  renderLink,
  summary,
  rows,
  runs,
  onOpen,
}: BoardDndProps) {
  // A drop ends with a click on the card under the pointer; that click isn't an open. The flag clears
  // on the next macrotask, after the browser has dispatched that click.
  const justDropped = useRef(false);
  const open = (task: TaskDto) => {
    if (!justDropped.current) onOpen(task);
  };
  // The card being dragged, drawn in an overlay above every column so no column clips it.
  const [dragging, setDragging] = useState<TaskDto | null>(null);
  // The column under a dragged card, when it would take the card; null when nothing is dragged.
  const [targetKey, setTargetKey] = useState<string | null>(null);
  const endDrag = () => {
    setDragging(null);
    setTargetKey(null);
    justDropped.current = true;
    setTimeout(() => {
      justDropped.current = false;
    }, 0);
  };
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // A finger that moves at once scrolls the board; one that rests on a card picks it up.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Enter is left to open the card's details, but it still ends a drag that is under way.
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  );
  const titles = new Map<string, string>(
    layout.flatMap((c) => c.tasks.map((t) => [t.id, t.title] as const)),
  );
  const title = (id: string | number) => titles.get(String(id)) ?? 'The card';
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${title(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${title(active.id)} is over ${String(over.id).startsWith('column:') ? 'an empty space' : title(over.id)}.`
        : `${title(active.id)} is over no column.`,
    onDragEnd: ({ active, over }) =>
      over ? `${title(active.id)} was dropped.` : `${title(active.id)} was put back.`,
    onDragCancel: ({ active }) => `Moving ${title(active.id)} was cancelled.`,
  };
  const taskOf = (id: string | number) =>
    layout.flatMap((c) => c.tasks).find((t) => t.id === String(id));
  function handleDragStart({ active }: DragStartEvent) {
    setDragging(taskOf(active.id) ?? null);
  }
  function handleDragOver({ active, over }: DragOverEvent) {
    const target = dropTarget(layout, over === null ? null : String(over.id));
    const task = taskOf(active.id);
    setTargetKey(
      target !== null && task !== undefined && accepts(task.id, target)
        ? columnKeyId(target.key)
        : null,
    );
  }
  function handleDragEnd({ active, over }: DragEndEvent) {
    endDrag();
    const target = dropTarget(layout, over === null ? null : String(over.id));
    if (target === null) return;
    const taskId = layout.flatMap((c) => c.tasks).find((t) => t.id === String(active.id))?.id;
    if (taskId === undefined) return;
    onDrop(taskId, target);
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={endDrag}
      accessibility={{ announcements }}
    >
      {layout.map((column) => {
        const cards = shown(column);
        const refusal = dragRefusal(column.key);
        const row = rows(column);
        const { labels, after } = runs(cards);
        return (
          <DroppableColumn key={columnKeyId(column.key)} column={column}>
            {(listRef) =>
              renderColumn(
                column,
                <SortableContext
                  items={cards.map((t) => t.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {cards.map((task) => (
                    <Fragment key={task.id}>
                      {labels.has(task.id) ? (
                        <Text
                          component="li"
                          size="xs"
                          c="dimmed"
                          truncate
                          px={8}
                          pt={4}
                          data-testid="goal-run"
                        >
                          {labels.get(task.id)}
                        </Text>
                      ) : null}
                      {after.has(task.id) ? <Box component="li" role="presentation" h={4} /> : null}
                      <SortableCard
                        task={task}
                        refusal={refusal}
                        menu={renderMenu(task)}
                        link={renderLink(task)}
                        summary={summary(task)}
                        row={row}
                        onOpen={() => {
                          open(task);
                        }}
                      >
                        {renderCard(task, row)}
                      </SortableCard>
                    </Fragment>
                  ))}
                </SortableContext>,
                listRef,
                targetKey === columnKeyId(column.key),
              )
            }
          </DroppableColumn>
        );
      })}
      {/* Portaled to the body, so neither a column nor its scroll area clips the card in flight. */}
      {createPortal(
        <DragOverlay {...(styles['dragged'] === undefined ? {} : { className: styles['dragged'] })}>
          {dragging ? renderCard(dragging, false) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}
