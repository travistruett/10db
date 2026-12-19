import type { LinearIssueRow } from '@10db/contracts';
import { Box, Checkbox, Group, Text, UnstyledButton } from '@mantine/core';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { groupTickable, tickable, withoutMarkdown, type IssueGroup } from './issue-list-model';

const ROW = 40;
const GROUP = 40;
const PEEK = 190;
const STRIPE = 'color-mix(in srgb, var(--mantine-color-text) 3%, transparent)';
const HOVER = 'color-mix(in srgb, var(--mantine-color-text) 6%, transparent)';

type Item =
  | { readonly kind: 'group'; readonly group: IssueGroup }
  | { readonly kind: 'row'; readonly issue: LinearIssueRow }
  | { readonly kind: 'peek'; readonly issue: LinearIssueRow };

/** What marks a row: why it can't be ticked, or what the builder should know before ticking it. */
export function marksOf(issue: LinearIssueRow): { text: string; tone: 'dim' | 'warn' | 'on' }[] {
  if (issue.taskId !== null) return [{ text: 'On the Board', tone: 'on' }];
  const marks: { text: string; tone: 'dim' | 'warn' | 'on' }[] = [];
  if (issue.blockedBy.length > 0)
    marks.push({ text: `Blocked by ${issue.blockedBy.join(', ')}`, tone: 'dim' });
  if (issue.openSubIssues > 0) {
    const n = `${String(issue.openSubIssues)}${issue.subIssuesMore ? '+' : ''}`;
    marks.push({ text: `${n} sub-issue${issue.openSubIssues === 1 ? '' : 's'}`, tone: 'dim' });
  }
  if (issue.criteria.length === 0) marks.push({ text: 'No “done when”', tone: 'dim' });
  return marks;
}

function Peek({ issue }: { readonly issue: LinearIssueRow }) {
  // The title repeats here only when the row above cut it: the DOM is read after layout, so the text is hidden until then.
  const title = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const row = document.querySelector<HTMLElement>(`[data-row-title="${issue.key}"]`);
    if (title.current !== null)
      title.current.hidden = !(row !== null && row.scrollWidth > row.clientWidth);
  }, [issue.key]);
  return (
    <Box pl={122} pr="xl" pb="sm" fz="sm" data-testid={`linear-peek-${issue.key}`}>
      <Text ref={title} size="sm" fw={500} style={{ overflowWrap: 'anywhere' }}>
        {issue.title}
      </Text>
      {issue.labels.length === 0 ? null : (
        <Text size="xs" c="dimmed" mt={2}>
          {issue.labels.join(' · ')}
        </Text>
      )}
      {issue.why === '' ? null : (
        <>
          <Text size="xs" c="dimmed" mt={6}>
            Why
          </Text>
          <Text size="sm">{issue.why}</Text>
        </>
      )}
      <Text size="xs" c="dimmed" mt={6}>
        Done when
      </Text>
      {issue.criteria.length === 0 ? (
        <Text size="sm" c="dimmed">
          The issue doesn’t say.
        </Text>
      ) : (
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {issue.criteria.map((criterion) => (
            <li key={criterion}>{withoutMarkdown(criterion)}</li>
          ))}
        </ul>
      )}
    </Box>
  );
}

/**
 * The rows, virtual: only those in view are mounted, so 2,000 issues scroll and filter as smoothly as twenty. A
 * group's heading stays at the top while its rows scroll under it.
 */
export function IssueList({
  groups,
  listed,
  selected,
  opened,
  onToggle,
  onToggleGroup,
  onPeek,
  onOpenTask,
}: {
  readonly groups: readonly IssueGroup[];
  readonly listed: readonly LinearIssueRow[];
  readonly selected: ReadonlySet<string>;
  readonly opened: string | null;
  readonly onToggle: (issue: LinearIssueRow) => void;
  readonly onToggleGroup: (group: IssueGroup, on: boolean) => void;
  readonly onPeek: (id: string | null) => void;
  readonly onOpenTask: (issue: LinearIssueRow) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const items = useMemo<Item[]>(
    () =>
      groups.flatMap((group): Item[] => [
        { kind: 'group', group },
        ...group.rows.flatMap((issue): Item[] =>
          issue.id === opened
            ? [
                { kind: 'row', issue },
                { kind: 'peek', issue },
              ]
            : [{ kind: 'row', issue }],
        ),
      ]),
    [groups, opened],
  );
  const headings = useMemo(
    () => items.flatMap((item, at) => (item.kind === 'group' ? [at] : [])),
    [items],
  );
  const active = useRef(0);
  // oxlint-disable-next-line react/incompatible-library -- the compiler skips this component, which is why it is its own.
  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: (at) => {
      const kind = items[at]?.kind;
      return kind === 'group' ? GROUP : kind === 'peek' ? PEEK : ROW;
    },
    overscan: 10,
    rangeExtractor: (range: Range) => {
      active.current = headings.findLast((at) => range.startIndex >= at) ?? 0;
      return [...new Set([active.current, ...defaultRangeExtractor(range)])].toSorted(
        (a, b) => a - b,
      );
    },
  });

  const heading = items[active.current];
  const activeGroup = heading?.kind === 'group' ? heading.group : undefined;

  return (
    <Box
      ref={scroller}
      data-testid="linear-issue-list"
      style={{ flex: 1, minHeight: 0, overflowY: 'auto', position: 'relative' }}
    >
      <div style={{ height: virtual.getTotalSize(), position: 'relative', width: '100%' }}>
        {activeGroup === undefined ? null : (
          <div style={{ position: 'sticky', top: 0, height: 0, zIndex: 2 }}>
            <div
              style={{
                position: 'absolute',
                width: '100%',
                background: 'var(--mantine-color-body)',
              }}
            >
              <GroupHeading
                group={activeGroup}
                listed={listed}
                selected={selected}
                onToggleGroup={onToggleGroup}
              />
            </div>
          </div>
        )}
        {virtual.getVirtualItems().map((v) => {
          const item = items[v.index];
          if (item === undefined || v.index === active.current) return null;
          return (
            <div
              key={v.key}
              data-index={v.index}
              ref={virtual.measureElement}
              style={{
                position: 'absolute',
                left: 0,
                width: '100%',
                transform: `translateY(${String(v.start)}px)`,
                background:
                  item.kind === 'group' || item.kind === 'peek'
                    ? 'var(--mantine-color-body)'
                    : v.index % 2 === 0
                      ? STRIPE
                      : 'transparent',
              }}
            >
              {item.kind === 'group' ? (
                <GroupHeading
                  group={item.group}
                  listed={listed}
                  selected={selected}
                  onToggleGroup={onToggleGroup}
                />
              ) : item.kind === 'peek' ? (
                <Peek issue={item.issue} />
              ) : (
                <Row
                  issue={item.issue}
                  checked={selected.has(item.issue.id)}
                  open={opened === item.issue.id}
                  onToggle={onToggle}
                  onPeek={onPeek}
                  onOpenTask={onOpenTask}
                />
              )}
            </div>
          );
        })}
      </div>
    </Box>
  );
}

function GroupHeading({
  group,
  listed,
  selected,
  onToggleGroup,
}: {
  readonly group: IssueGroup;
  readonly listed: readonly LinearIssueRow[];
  readonly selected: ReadonlySet<string>;
  readonly onToggleGroup: (group: IssueGroup, on: boolean) => void;
}) {
  const ticks = groupTickable(group, listed);
  const some = ticks.filter((issue) => selected.has(issue.id)).length;
  // A group whose rows are all tasks already shows its box ticked and off, like theirs.
  const onBoardAll = group.rows.length > 0 && group.rows.every((issue) => issue.taskId !== null);
  return (
    <Group
      gap="sm"
      px="md"
      py={9}
      wrap="nowrap"
      style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
    >
      <Checkbox
        size="xs"
        aria-label={`Select ${group.heading}`}
        disabled={ticks.length === 0}
        checked={ticks.length > 0 ? some === ticks.length : onBoardAll}
        indeterminate={some > 0 && some < ticks.length}
        onChange={(event) => {
          onToggleGroup(group, event.currentTarget.checked);
        }}
      />
      <Text fw={600} size="sm" truncate>
        {group.heading}
      </Text>
      <Text size="xs" c="dimmed">
        {ticks.length < group.rows.length && group.rows.some((issue) => issue.taskId === null)
          ? `${String(ticks.length)} of ${String(group.rows.length)}`
          : group.rows.length}
      </Text>
    </Group>
  );
}

function Row({
  issue,
  checked,
  open,
  onToggle,
  onPeek,
  onOpenTask,
}: {
  readonly issue: LinearIssueRow;
  readonly checked: boolean;
  readonly open: boolean;
  readonly onToggle: (issue: LinearIssueRow) => void;
  readonly onPeek: (id: string | null) => void;
  readonly onOpenTask: (issue: LinearIssueRow) => void;
}) {
  const onBoard = !tickable(issue);
  const marks = marksOf(issue);
  return (
    <Group
      gap="sm"
      px="md"
      wrap="nowrap"
      mih={ROW}
      style={{ cursor: 'default' }}
      onMouseEnter={(event) => {
        event.currentTarget.style.background = HOVER;
      }}
      onMouseLeave={(event) => {
        event.currentTarget.style.background = '';
      }}
    >
      <Checkbox
        size="xs"
        tabIndex={-1}
        aria-label={`Select ${issue.key}`}
        disabled={onBoard}
        // A row already on the Board reads as in, not as an empty box that cannot be ticked.
        checked={onBoard || checked}
        onChange={() => {
          onToggle(issue);
        }}
      />
      <UnstyledButton
        aria-expanded={onBoard ? undefined : open}
        aria-label={onBoard ? `Open the task for ${issue.key}` : `${issue.key} ${issue.title}`}
        onClick={() => {
          if (onBoard) onOpenTask(issue);
          else onPeek(open ? null : issue.id);
        }}
        onKeyDown={(event) => {
          if (event.key !== ' ' || onBoard) return;
          event.preventDefault();
          onToggle(issue);
        }}
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          padding: '9px 0',
        }}
      >
        <Text size="xs" c="dimmed" w={68} style={{ flex: 'none', whiteSpace: 'nowrap' }}>
          {issue.key}
        </Text>
        <Text size="sm" truncate data-row-title={issue.key} {...(onBoard ? { c: 'dimmed' } : {})}>
          {issue.title}
        </Text>
      </UnstyledButton>
      {marks.map((mark) => (
        <Text
          key={mark.text}
          size="xs"
          c={mark.tone === 'warn' ? 'yellow' : mark.tone === 'on' ? 'teal' : 'dimmed'}
          style={{ flex: 'none', whiteSpace: 'nowrap' }}
        >
          {mark.text}
        </Text>
      ))}
      <Text size="xs" c="dimmed" w={80} ta="right" style={{ flex: 'none' }} truncate>
        {issue.status.name}
      </Text>
    </Group>
  );
}
