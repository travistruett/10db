import { IN_TURN_STATES, type ChatDto, type ProjectId, type ProjectViewDto } from '@10db/contracts';
import {
  closestCenter,
  DndContext,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Box, Menu, Text, UnstyledButton } from '@mantine/core';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchChats } from '../../daemon/chat-queries';
import {
  readCollapsed,
  SESSIONS_COLLAPSED_KEY,
  writeCollapsed,
} from '../../shell/collapsed-projects';
import { FolderGroup } from '../../shell/folder-group';
import { useFrameSlots } from '../../shell/frame-slots';
import { Panel } from '../../shell/panel';
import { PanelActions, PanelCreate } from '../../shell/panel-actions';
import { PanelSearch } from '../../shell/panel-search';
import { ProjectTile } from '../../shell/project-tile';
import { useNow } from '../../shell/relative';
import { shortAgo } from '../factory/short-ago';
import { canOpenTerminal } from './can-open-terminal';
import { canNest } from './nested';
import {
  dropTarget,
  panelRowProject,
  rowsInside,
  unfoldedRows,
  type PanelGroup,
  type PanelRow,
} from './panel-order';
import { foldedState, RowMark, type RowState } from './row-state';
import { SessionRow } from './session-row';
import classes from './session-row.module.css';
import { SessionMenuItems } from './session-menu';
import { sessionName } from './tab-info';
import { toggled } from '../../shell/toggled';

/** Up to this many rows the panel draws every row; past it, only the rows in view. */
export const VIRTUAL_FROM = 200;

const ROW_HEIGHT = 30;
const GROUP_HEIGHT = 28;
/** The same on the phone, where a finger does the picking. */
const PHONE_ROW_HEIGHT = 56;
const PHONE_GROUP_HEIGHT = 40;

type Item =
  | { readonly kind: 'group'; readonly projectId: ProjectId }
  | { readonly kind: 'row'; readonly row: PanelRow };

export interface SessionsPanelProps {
  readonly groups: readonly PanelGroup[];
  readonly projects: readonly ProjectViewDto[];
  readonly selectedKey: string | null;
  readonly states: ReadonlyMap<string, RowState>;
  /** The rows folded over those nested in them, by key. */
  readonly folded: ReadonlySet<string>;
  readonly onFold: (row: PanelRow, folded: boolean) => void;
  readonly onSelect: (row: PanelRow) => void;
  readonly onClose: (row: PanelRow) => void;
  readonly onNew: () => void;
  readonly onRename: (row: PanelRow) => void;
  readonly onNest: (chat: ChatDto) => void;
  readonly onArchive: (row: PanelRow) => void;
  readonly onOpenInTerminal: (row: PanelRow) => void;
  readonly onMakeTask: (row: PanelRow) => void;
  /** A session was dragged to the place of another in its project. */
  readonly onReorder: (chat: ChatDto, position: number) => void;
  /** A session a search found: closed and archived ones come back first. */
  readonly onOpenFound: (chat: ChatDto) => void;
}

const capitalized = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** The sessions of a project that is no longer in the list are grouped under these words, with no mark. */
const REMOVED_PROJECT = 'Removed project';

function Found({
  chat,
  projectName,
  onOpen,
}: {
  readonly chat: ChatDto;
  readonly projectName: string;
  readonly onOpen: () => void;
}): ReactNode {
  const how = chat.archivedAt !== null ? 'archived' : chat.tabPosition === null ? 'closed' : 'open';
  return (
    <div role="listitem">
      <UnstyledButton
        className={classes['row']}
        onClick={onOpen}
        aria-label={`${chat.title}, ${projectName}, ${how}`}
      >
        <ProjectTile name={projectName} projectId={chat.projectId} size={14} />
        <span className={classes['title']}>{chat.title}</span>
        {how === 'open' ? null : (
          <Text size="xs" c="dimmed">
            {how}
          </Text>
        )}
      </UnstyledButton>
    </div>
  );
}

/**
 * The Sessions panel (shell spec §1.3): every open session by project, a search across all of them, a
 * right-click menu and drag to reorder; Recently closed is the title switcher's. Past 200 rows only the rows in
 * view are drawn, and drag is off, since a row that is not drawn cannot be a drop.
 */
export function SessionsPanel(props: SessionsPanelProps): ReactNode {
  const { projects, selectedKey, states, folded } = props;
  const { listFirst: onPhone } = useFrameSlots();
  const now = useNow();
  // A fresh tab has no row: the pane's New Session title and its open composer say where the builder is, and
  // New Session is the button above. A project with only a fresh tab has no group.
  const groups = props.groups.flatMap((g): PanelGroup[] => {
    const rows = g.rows.filter((r) => r.kind === 'chat');
    return rows.length === 0 ? [] : [{ ...g, rows }];
  });
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<{
    readonly row: PanelRow;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const search = useSearchChats(query);
  const [collapsed, setCollapsed] = useState(() => readCollapsed(SESSIONS_COLLAPSED_KEY));
  useEffect(() => {
    writeCollapsed(SESSIONS_COLLAPSED_KEY, collapsed);
  }, [collapsed]);
  const toggle = (projectId: ProjectId): void => {
    setCollapsed((now) => toggled(now, projectId));
  };
  const isOpen = (g: PanelGroup): boolean => !collapsed.has(g.projectId);
  // A folded group still shows the selected session, as Slack's folded sections do, so the row the content
  // shows is always in the list.
  const shownRows = (g: PanelGroup): readonly PanelRow[] =>
    isOpen(g)
      ? unfoldedRows(g.rows, folded, selectedKey)
      : g.rows.filter((r) => r.key === selectedKey);
  const scroller = useRef<HTMLDivElement | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // A finger that moves at once scrolls the list; one that rests on a row picks it up.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  const nameOf = (id: ProjectId): string => projects.find((p) => p.id === id)?.name ?? '';
  // Until the project list has arrived a group's name is unknown, not removed.
  const groupLabel = (id: ProjectId): string => {
    const name = nameOf(id);
    return name !== '' ? name : projects.length > 0 ? REMOVED_PROJECT : '';
  };
  const items: Item[] = groups.flatMap((g): Item[] => [
    { kind: 'group', projectId: g.projectId },
    ...shownRows(g).map((row): Item => ({ kind: 'row', row })),
  ]);
  const rowCount = items.filter((i) => i.kind === 'row').length;
  const virtual = rowCount > VIRTUAL_FROM;
  const searching = query.trim() !== '';

  // The compiler skips this component, as it does the conversation list: the virtualizer's functions cannot be memoized.
  // oxlint-disable-next-line react/incompatible-library -- the skip is intended.
  const virtualizer = useVirtualizer({
    count: virtual ? items.length : 0,
    getScrollElement: () => scroller.current,
    estimateSize: (i) =>
      items[i]?.kind === 'group'
        ? onPhone
          ? PHONE_GROUP_HEIGHT
          : GROUP_HEIGHT
        : onPhone
          ? PHONE_ROW_HEIGHT
          : ROW_HEIGHT,
    // Keyed by what each item is, so a fold that keeps the count still gives a header and a row their own sizes.
    getItemKey: (i) => {
      const item = items[i];
      if (item === undefined) return i;
      return item.kind === 'group' ? `group:${item.projectId}` : item.row.key;
    },
    overscan: 12,
    // Until the list is measured, a panel's worth of rows is drawn.
    initialRect: { width: 260, height: 600 },
  });

  // Tab reaches the selected row, or the first one while none is selected.
  const allRows = items.flatMap((i) => (i.kind === 'row' ? [i.row] : []));
  const tabbableKey = (allRows.find((r) => r.key === selectedKey) ?? allRows[0])?.key ?? null;

  // The selected row stays in view when a key, not a click, selected it.
  const selectedIndex = items.findIndex((i) => i.kind === 'row' && i.row.key === selectedKey);
  useEffect(() => {
    if (selectedIndex < 0) return;
    if (virtual) virtualizer.scrollToIndex(selectedIndex);
    else {
      const row = scroller.current?.querySelector('[role="option"][aria-selected="true"]');
      if (row instanceof HTMLElement && typeof row.scrollIntoView === 'function')
        row.scrollIntoView({ block: 'nearest' });
    }
    // Only a change of the selected row scrolls; the virtualizer is a new object every render.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [selectedKey, virtual]);

  const renderRow = (row: PanelRow): ReactNode => {
    const project = nameOf(panelRowProject(row));
    if (row.kind === 'fresh') return null;
    const inside = rowsInside(
      groups.flatMap((g) => g.rows),
      row.key,
    );
    // The selected session stays drawn inside a folded one, whose fold hides what is in it as well.
    const open = !folded.has(row.key) && !row.under.some((key) => folded.has(key));
    const hidden = open ? [] : inside.filter((r) => r.key !== selectedKey);
    const own = states.get(row.key);
    const state =
      own === undefined
        ? undefined
        : foldedState(
            own,
            hidden.flatMap((r) => states.get(r.key) ?? []),
          );
    const label = row.chat.conversation.capabilities.label;
    const at = row.chat.lastReplyAt ?? row.chat.lastActivityAt;
    return (
      <SessionRow
        key={row.key}
        rowKey={row.key}
        title={row.chat.title}
        {...(state === undefined ? {} : { state })}
        from={row.chat.from}
        name={sessionName(row.chat.title, project, state?.spoken ?? '')}
        detail={[project, label].filter((p) => p !== '').join(' · ')}
        selected={row.key === selectedKey}
        tabbable={row.key === tabbableKey}
        level={row.under.length}
        {...(inside.length === 0
          ? {}
          : {
              fold: {
                open,
                hidden: hidden.length,
                onToggle: () => {
                  props.onFold(row, open);
                },
              },
            })}
        draggable={!virtual && !searching}
        onSelect={() => {
          props.onSelect(row);
        }}
        onClose={() => {
          props.onClose(row);
        }}
        onArchive={
          // A turn, or work that outlives it: archiving would stop either.
          IN_TURN_STATES.has(row.chat.conversation.state) || state?.mark === RowMark.Working
            ? null
            : () => {
                props.onArchive(row);
              }
        }
        onRename={() => {
          props.onRename(row);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          // A finger resting on the row picks it up; there its menu is on its button.
          if (!onPhone) setMenu({ row, x: event.clientX, y: event.clientY });
        }}
        {...(onPhone
          ? {
              phone: {
                line: [
                  state === undefined || state.spoken === '' ? label : capitalized(state.spoken),
                  ...(at === null ? [] : [shortAgo(at, now)]),
                ].join(' · '),
                onMenu: ({ x, y }: { readonly x: number; readonly y: number }) => {
                  setMenu({ row, x, y });
                },
              },
            }
          : {})}
      />
    );
  };

  const dragEnd = ({ active, over }: DragEndEvent): void => {
    if (over === null) return;
    const drop = dropTarget(
      groups.flatMap((g) => g.rows),
      String(active.id),
      String(over.id),
    );
    if (drop !== null) props.onReorder(drop.chat, drop.position);
  };

  const header = (g: PanelGroup): ReactNode => (
    <FolderGroup
      label={groupLabel(g.projectId)}
      open={isOpen(g)}
      onToggle={() => {
        toggle(g.projectId);
      }}
    />
  );
  const groupHeaderOf = (projectId: ProjectId): ReactNode => {
    const g = groups.find((group) => group.projectId === projectId);
    return g === undefined ? null : header(g);
  };

  const list = (
    <div role="listbox" aria-label="Sessions" style={{ outline: 'none' }}>
      {groups.map((g) => (
        <div key={g.projectId} role="presentation">
          {header(g)}
          {shownRows(g).map(renderRow)}
        </div>
      ))}
    </div>
  );

  const virtualList = (
    <div
      role="listbox"
      aria-label="Sessions"
      className={classes['fixed']}
      style={{ height: virtualizer.getTotalSize(), position: 'relative', outline: 'none' }}
    >
      {virtualizer.getVirtualItems().map((v) => {
        const item = items[v.index];
        if (item === undefined) return null;
        return (
          <div
            key={v.key}
            role="presentation"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: v.size,
              transform: `translateY(${String(v.start)}px)`,
            }}
          >
            {item.kind === 'group' ? groupHeaderOf(item.projectId) : renderRow(item.row)}
          </div>
        );
      })}
    </div>
  );

  const menuChat = menu?.row.kind === 'chat' ? menu.row.chat : null;
  // From Linear needs the rail's project; with none the ⋯ has nothing in it, so it is left out.
  return (
    <Panel section="sessions" title="Sessions">
      <Box
        style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}
        aria-label="Sessions panel"
        component="nav"
      >
        <PanelActions
          create={
            <PanelCreate hint="⌘T" onClick={props.onNew}>
              New Session
            </PanelCreate>
          }
        />
        <Box pt={4} pb={12}>
          <PanelSearch
            aria-label="Search sessions"
            placeholder="Search sessions"
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
            }}
          />
        </Box>
        <div
          ref={scroller}
          style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'none' }}
        >
          {searching ? (
            <>
              <div role="list" aria-label="Search results">
                {search.rows.map((chat) => (
                  <Found
                    key={chat.id}
                    chat={chat}
                    projectName={nameOf(chat.projectId)}
                    onOpen={() => {
                      props.onOpenFound(chat);
                      setQuery('');
                    }}
                  />
                ))}
              </div>
              {search.rows.length === 0 && !search.isFetching ? (
                <Text size="xs" c="dimmed" px="xs" py="xs">
                  No session matches.
                </Text>
              ) : null}
            </>
          ) : virtual ? (
            virtualList
          ) : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dragEnd}>
              <SortableContext
                items={groups.flatMap((g) =>
                  shownRows(g)
                    .filter((r) => r.kind === 'chat')
                    .map((r) => r.key),
                )}
                strategy={verticalListSortingStrategy}
              >
                {list}
              </SortableContext>
            </DndContext>
          )}
        </div>
      </Box>
      <Menu
        opened={menu !== null}
        onClose={() => {
          setMenu(null);
        }}
        position={onPhone ? 'bottom-end' : 'bottom-start'}
        withinPortal
      >
        <Menu.Target>
          <Box
            aria-hidden="true"
            style={{
              position: 'fixed',
              left: menu?.x ?? 0,
              top: menu?.y ?? 0,
              width: 0,
              height: 0,
            }}
          />
        </Menu.Target>
        <Menu.Dropdown>
          {menu === null ? null : (
            <SessionMenuItems
              actions={{
                ...(menuChat === null
                  ? {}
                  : {
                      onRename: () => {
                        props.onRename(menu.row);
                      },
                      ...(canNest(menuChat) && projects.some((p) => p.id === menuChat.projectId)
                        ? {
                            onNest: () => {
                              props.onNest(menuChat);
                            },
                          }
                        : {}),
                      ...(canOpenTerminal(menuChat.conversation) &&
                      projects.some((p) => p.id === menuChat.projectId)
                        ? {
                            onOpenInTerminal: () => {
                              props.onOpenInTerminal(menu.row);
                            },
                          }
                        : {}),
                      onMakeTask: () => {
                        props.onMakeTask(menu.row);
                      },
                      onArchive: () => {
                        props.onArchive(menu.row);
                      },
                    }),
                onClose: () => {
                  props.onClose(menu.row);
                },
              }}
            />
          )}
        </Menu.Dropdown>
      </Menu>
    </Panel>
  );
}
