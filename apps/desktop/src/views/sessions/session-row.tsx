import { Loader, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconArchive,
  IconCheck,
  IconChevronRight,
  IconDots,
  IconGitPullRequest,
  IconInbox,
  IconLayoutKanban,
  IconListCheck,
  IconRadar2,
  IconPlayerPause,
  IconX,
  type Icon,
} from '@tabler/icons-react';
import { ChatOriginKind, type ChatOrigin } from '@10db/contracts';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { originWords } from './origin';
import { RowMark, type RowState } from './row-state';
import classes from './session-row.module.css';

/** Where a row's title starts, under its project's folder name, and how far each level sits in from the one above. */
const ROW_INSET = 24;
const LEVEL_INDENT = 16;

/** The marks that say a session needs the builder or has stopped, which hovering the row does not hide. */
const WARNING_MARKS: ReadonlySet<RowMark> = new Set([
  RowMark.NeedsYou,
  RowMark.Error,
  RowMark.Paused,
]);

/** The mark at a row's right: a spinner (a still dot under reduced motion) or a glyph, each its own shape. */
export function MarkIcon({ mark }: { readonly mark: RowMark }): ReactNode {
  switch (mark) {
    case RowMark.Working:
      return (
        <>
          <Loader size={12} className={classes['spin']} aria-hidden="true" />
          <span className={classes['dot']} aria-hidden="true" />
        </>
      );
    case RowMark.NeedsYou:
      return <IconAlertCircle size={14} stroke={1.5} color="var(--mantine-color-yellow-filled)" />;
    case RowMark.Error:
      return <IconAlertTriangle size={14} stroke={1.5} color="var(--mantine-color-red-filled)" />;
    case RowMark.Paused:
      return <IconPlayerPause size={14} stroke={1.5} color="var(--mantine-color-orange-filled)" />;
    case RowMark.PullRequest:
      return <IconGitPullRequest size={14} stroke={1.5} color="var(--mantine-color-dimmed)" />;
    case RowMark.Merged:
      return <IconCheck size={14} stroke={1.5} color="var(--mantine-color-green-filled)" />;
    case RowMark.PlanWaiting:
      return <IconListCheck size={14} stroke={1.5} color="var(--mantine-color-blue-filled)" />;
  }
}

/** The mark of what a session was started to discuss: the view it is asked from. */
const ORIGIN_MARKS: Readonly<Record<ChatOriginKind, Icon>> = {
  [ChatOriginKind.Task]: IconLayoutKanban,
  [ChatOriginKind.InboxCard]: IconInbox,
  [ChatOriginKind.RadarReport]: IconRadar2,
  [ChatOriginKind.RadarFinding]: IconRadar2,
};

export interface SessionRowProps {
  /** The row's key: what the panel and the keys agree on. */
  readonly rowKey: string;
  readonly title: string;
  readonly state?: RowState;
  /** What the chat was started to discuss; the row says so beside the title, apart from its state mark. */
  readonly from?: ChatOrigin | null;
  /** The accessible name: title, project and what the state says. */
  readonly name: string;
  /** The tooltip's second line: the project and the agent. */
  readonly detail: string;
  readonly selected: boolean;
  /** The one row of the list the Tab key reaches; the arrow keys move between the rows from there. */
  readonly tabbable: boolean;
  /** How many sessions it hangs under. */
  readonly level: number;
  /** Its fold over the sessions nested in it, and how many of them it hides; left out where none is. */
  readonly fold?: {
    readonly open: boolean;
    readonly hidden: number;
    readonly onToggle: () => void;
  };
  /** Whether a drag can move this row. */
  readonly draggable: boolean;
  readonly onSelect: () => void;
  readonly onClose: () => void;
  /**
   * Archives the session, which the hovered row offers; a fresh tab has nothing to archive, so without this it offers
   * ×. Null while a turn runs, which archiving would stop: the row then offers nothing, and its menu still does.
   */
  readonly onArchive?: (() => void) | null;
  readonly onRename: () => void;
  readonly onContextMenu: (event: MouseEvent) => void;
  /**
   * The row as the phone draws it: tall enough for a finger, with a line under the title and its menu on a button.
   * There is no pointer to hover it, so nothing about it waits for one.
   */
  readonly phone?: {
    /** What the session is doing, or its agent, and when it last spoke. */
    readonly line: string;
    readonly onMenu: (at: { readonly x: number; readonly y: number }) => void;
  };
}

/**
 * One 32 px row of the panel: its title and one state mark (where the session works is its strip's line). Hovered,
 * Archive (× on a fresh tab) takes the mark's place; the mark alone tells a state, by its shape as well as its colour.
 */
export function SessionRow({
  rowKey,
  title,
  state,
  from = null,
  name,
  detail,
  selected,
  tabbable,
  level,
  fold,
  draggable,
  onSelect,
  onClose,
  onArchive,
  onRename,
  onContextMenu,
  phone,
}: SessionRowProps) {
  // dnd-kit's sortable handle is a bag of refs and listeners the compiler cannot analyze.
  'use no memo';
  const sortable = useSortable({ id: rowKey, disabled: !draggable });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      onSelect();
    } else if (event.key === 'Delete') {
      event.preventDefault();
      onClose();
    } else if (
      fold !== undefined &&
      event.key === (fold.open ? 'ArrowLeft' : 'ArrowRight') &&
      !event.metaKey &&
      !event.altKey &&
      !event.ctrlKey
    ) {
      event.preventDefault();
      fold.onToggle();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const rows = [
        ...(event.currentTarget.closest('[role="listbox"]')?.querySelectorAll('[role="option"]') ??
          []),
      ];
      const at = rows.indexOf(event.currentTarget);
      const target =
        event.key === 'Home'
          ? rows[0]
          : event.key === 'End'
            ? rows.at(-1)
            : rows[at + (event.key === 'ArrowDown' ? 1 : -1)];
      if (target instanceof HTMLElement) {
        event.preventDefault();
        target.focus();
      }
    }
  };
  const OriginMark = from === null ? null : ORIGIN_MARKS[from.kind];
  return (
    <Tooltip
      openDelay={500}
      withinPortal
      multiline
      disabled={sortable.isDragging || phone !== undefined}
      position="right"
      label={
        <>
          <Text size="xs" fw={600}>
            {title}
          </Text>
          <Text size="xs">{detail}</Text>
        </>
      }
    >
      <div
        ref={(node) => {
          sortable.setNodeRef(node);
        }}
        role="option"
        aria-label={name}
        aria-selected={selected}
        tabIndex={tabbable ? 0 : -1}
        className={`${classes['row'] ?? ''} ${classes['nested'] ?? ''}`}
        data-selected={selected ? '' : undefined}
        data-phone={phone === undefined ? undefined : ''}
        data-offers={onArchive === null ? undefined : ''}
        data-state={state?.mark ?? 'idle'}
        data-level={level}
        data-fold={fold === undefined ? undefined : fold.open ? 'open' : 'closed'}
        aria-describedby={sortable.attributes['aria-describedby']}
        {...sortable.listeners}
        onClick={onSelect}
        onDoubleClick={onRename}
        onContextMenu={onContextMenu}
        onKeyDown={onKeyDown}
        style={{
          ...(level === 0 ? {} : { paddingLeft: ROW_INSET + level * LEVEL_INDENT }),
          transform: CSS.Transform.toString(
            sortable.transform === null ? null : { ...sortable.transform, x: 0 },
          ),
          transition: sortable.transition,
          opacity: sortable.isDragging ? 0.6 : 1,
        }}
      >
        {from === null || OriginMark === null ? null : (
          <Tooltip label={originWords(from)} openDelay={300} withinPortal>
            <span className={classes['origin']} data-origin={from.kind}>
              <OriginMark size={14} stroke={1.5} color="var(--mantine-color-dimmed)" />
            </span>
          </Tooltip>
        )}
        <span
          className={classes['title']}
          style={{
            fontWeight: selected || state?.bold === true ? 600 : 400,
            ...(state?.dim === true ? { color: 'var(--mantine-color-dimmed)' } : {}),
          }}
        >
          {title}
          {phone === undefined ? null : <span className={classes['line']}>{phone.line}</span>}
        </span>
        {/* The arrow keys on the row are the keyboard's way to fold; this is the pointer's. */}
        {fold === undefined ? null : (
          <span
            aria-hidden="true"
            className={classes['fold']}
            data-testid="fold"
            onClick={(event) => {
              event.stopPropagation();
              fold.onToggle();
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
            }}
          >
            <IconChevronRight size={12} stroke={1.75} />
          </span>
        )}
        <span className={classes['end']}>
          {fold === undefined || fold.hidden === 0 ? null : (
            <span className={classes['count']}>{fold.hidden}</span>
          )}
          {state?.mark === undefined || state.mark === null ? null : (
            <span
              className={classes['mark']}
              data-mark={state.mark}
              data-warning={WARNING_MARKS.has(state.mark) ? '' : undefined}
            >
              <MarkIcon mark={state.mark} />
            </span>
          )}
          {phone === undefined ? (
            onArchive === null ? null : (
              // The menu's Archive and Close are the keyboard's way; this is the pointer's.
              <Tooltip
                label={onArchive === undefined ? 'Close' : 'Archive'}
                openDelay={300}
                withinPortal
              >
                <span
                  aria-hidden="true"
                  className={classes['close']}
                  data-testid={onArchive === undefined ? 'row-close' : 'row-archive'}
                  onClick={(event) => {
                    event.stopPropagation();
                    (onArchive ?? onClose)();
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                  }}
                >
                  {onArchive === undefined ? (
                    <IconX size={12} stroke={1.5} />
                  ) : (
                    <IconArchive size={14} stroke={1.5} />
                  )}
                </span>
              </Tooltip>
            )
          ) : (
            <UnstyledButton
              aria-label={`Options for ${title}`}
              className={classes['more']}
              onClick={(event) => {
                event.stopPropagation();
                const at = event.currentTarget.getBoundingClientRect();
                phone.onMenu({ x: at.right, y: at.bottom });
              }}
            >
              <IconDots size={18} stroke={1.5} aria-hidden />
            </UnstyledButton>
          )}
        </span>
      </div>
    </Tooltip>
  );
}
