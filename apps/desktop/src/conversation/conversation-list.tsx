import type { ToolCallView } from '@10db/contracts';
import { Box, Button, ScrollArea, VisuallyHidden } from '@mantine/core';
import { useMergedRef } from '@mantine/hooks';
import { IconArrowDown } from '@tabler/icons-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  collapseWork,
  conversationArticles,
  conversationRows,
  rowId,
  type ConversationArticle,
  type ConversationRow,
} from './conversation-rows';
import { useHiddenEdges, type HiddenEdges } from '../shell/use-hidden-edges';
import type { ConversationEntry } from './entry';
import { ConversationEntryView } from './entry-view';
import { RowStateProvider, useOpenRow } from './row-state';
import type { FindTarget } from './find-bar';
import { clearMatches, FIND_SKIP_ATTRIBUTE, paintMatches, textRanges } from './find-highlight';
import { useListScrolled } from './list-scrolled';
import { EditGroupRow, ToolCallCard, ToolGroupRow } from './tool-call-card';
import { WorkRow } from './work-row';

/** Marks a row with the id of the entry it draws, or its group's first. */
const MESSAGE_ATTRIBUTE = 'data-message-id';
/** Articles mounted past each edge of the viewport, so a scroll rarely shows an empty gap. */
const OVERSCAN_ARTICLES = 6;
/** An article's height before it is measured; a two-line reply with its spacing. */
const estimateArticleSize = (): number => 72;
/** How far above the tail the builder reads before new rows stop pulling the list down. */
const FOLLOW_DISTANCE = 120;
/** How long after the reader's wheel, touch or key a scroll of the list is taken as theirs. */
const READER_SCROLL_MS = 1000;
/** Frames find waits for a scrolled-to article to mount before it gives up painting its matches. */
const FIND_FRAMES = 20;

type LoadFull = (callId: string) => Promise<string>;

export interface ConversationListProps {
  readonly entries: readonly ConversationEntry[];
  /** Marks the rows of these ids; each new `nonce` scrolls to the first of them again (Plan's Why?). */
  readonly highlight: { readonly ids: readonly string[]; readonly nonce: number } | null;
  /** Loads a call's full output or patch; without it, rows offer neither. */
  readonly loadFull?: LoadFull;
  /** Sends the builder's go-ahead for a call the judge held back softly. */
  readonly onAllow?: (call: ToolCallView) => void;
  /** The agent's hidden speaker heading: its capabilities' label, never a provider's name. */
  readonly agentLabel: string;
  /** A reply is streaming, so the list is `aria-busy` (sessions UI spec §7.4). */
  readonly busy?: boolean;
  /** Every step shows in place, never folded under "Worked · N Steps": a read-only log of the work. */
  readonly unfolded?: boolean;
  /** Which ends of the list have content scrolled out of view, as it changes (a pane draws edge shadows from it). */
  readonly onEdges?: (edges: HiddenEdges) => void;
  /** The find bar's match to scroll to and mark; each new `nonce` goes to it again. */
  readonly find?: FindTarget | null;
}

/** Where find sends the list: the article holding the match, which match it is there, and the runs to open. */
interface Reveal {
  readonly nonce: number;
  readonly query: string;
  readonly articleIndex: number;
  /** The match's place among the matches in its article, counted from 0. */
  readonly rank: number;
  readonly openIds: readonly string[];
}

/** The ids of the work runs, outermost first, whose rows draw entry `id`. */
function runsHolding(rows: readonly ConversationRow[], id: string): string[] {
  return rows.flatMap((row) =>
    row.kind === 'work' && idsOf(row).includes(id) ? [row.id, ...runsHolding(row.rows, id)] : [],
  );
}

function revealFor(articles: readonly ConversationArticle[], find: FindTarget): Reveal | null {
  const match = find.matches[find.current];
  if (match === undefined) return null;
  const articleIndex = articles.findIndex((a) =>
    a.rows.some((r) => idsOf(r).includes(match.entryId)),
  );
  const article = articles[articleIndex];
  if (article === undefined) return null;
  const ids = new Set(article.rows.flatMap(idsOf));
  const rank = find.matches.slice(0, find.current).filter((m) => ids.has(m.entryId)).length;
  return {
    nonce: find.nonce,
    query: find.query,
    articleIndex,
    rank,
    openIds: runsHolding(article.rows, match.entryId),
  };
}

/** The entry ids a row draws. */
function idsOf(row: ConversationRow): readonly string[] {
  switch (row.kind) {
    case 'entry':
      return [row.entry.id];
    case 'tool':
      return [row.entry.id, ...row.nested.map((n) => n.id)];
    case 'tool_group':
    case 'edit_group':
      return row.entries.map((e) => e.id);
    case 'work':
      return row.rows.flatMap(idsOf);
  }
}

const isToolRow = (row: ConversationRow): boolean => row.kind !== 'entry';

/**
 * Space above a row (sessions UI spec §7.1): 2 px between consecutive tool rows, 8 px around a run
 * of them, 12 px between replies.
 */
function gapAbove(before: ConversationRow | undefined, row: ConversationRow): number {
  if (before === undefined) return 0;
  if (isToolRow(before) && isToolRow(row)) return 2;
  if (isToolRow(before) || isToolRow(row)) return 8;
  return 12;
}

/**
 * The conversation as a windowed column of articles: one per builder message, and one per agent
 * turn holding its replies, tool rows and notices. Only the articles near the viewport are mounted;
 * `WindowedArticles` does that, apart from this component, so that scrolling re-renders the window
 * and never re-derives the rows of the whole conversation.
 */
export function ConversationList({
  entries,
  highlight,
  loadFull,
  onAllow,
  agentLabel,
  busy = false,
  unfolded = false,
  onEdges,
  find = null,
}: ConversationListProps) {
  const rows = conversationRows(entries);
  const articles = conversationArticles(unfolded ? rows : collapseWork(rows));
  const marked = new Set(highlight?.ids ?? []);
  const targetIndex =
    highlight === null
      ? -1
      : articles.findIndex((a) => a.rows.some((r) => idsOf(r).some((id) => marked.has(id))));
  return (
    <RowStateProvider>
      <WindowedArticles
        articles={articles}
        entryCount={entries.length}
        marked={marked}
        highlightNonce={highlight?.nonce}
        targetIndex={targetIndex}
        loadFull={loadFull}
        onAllow={onAllow}
        agentLabel={agentLabel}
        busy={busy}
        onEdges={onEdges}
        reveal={find === null ? null : revealFor(articles, find)}
      />
    </RowStateProvider>
  );
}

interface WindowedArticlesProps {
  readonly articles: readonly ConversationArticle[];
  /** Grows with every new entry, which may join the last article rather than start one. */
  readonly entryCount: number;
  readonly marked: ReadonlySet<string>;
  readonly highlightNonce: number | undefined;
  /** The article holding the first highlighted row, or -1. */
  readonly targetIndex: number;
  readonly loadFull: LoadFull | undefined;
  readonly onAllow: ((call: ToolCallView) => void) | undefined;
  readonly agentLabel: string;
  readonly busy: boolean;
  readonly onEdges: ((edges: HiddenEdges) => void) | undefined;
  readonly reveal: Reveal | null;
}

function WindowedArticles({
  articles,
  entryCount,
  marked,
  highlightNonce,
  targetIndex,
  loadFull,
  onAllow,
  agentLabel,
  busy,
  onEdges,
  reveal,
}: WindowedArticlesProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [aboveTail, setAboveTail] = useState(false);
  // The compiler skips a component that calls useVirtualizer, so this one is written by hand: a new
  // function each render would have the virtualizer recompute every article's position on each scroll.
  const getItemKey = useCallback((index: number) => articles[index]?.id ?? index, [articles]);
  // oxlint-disable-next-line react/incompatible-library -- the skip is why this is its own component.
  const virtualizer = useVirtualizer({
    count: articles.length,
    getScrollElement: () => viewport.current,
    estimateSize: estimateArticleSize,
    getItemKey,
    overscan: OVERSCAN_ARTICLES,
  });

  // Whether the builder reads at the end: a scroll of their own takes them off it, and reaching it puts them back.
  const atEnd = useRef(true);
  // Why? scrolls to the article holding the first marked row, then brings that row into view when
  // the article is taller than the viewport.
  useEffect(() => {
    if (highlightNonce === undefined || targetIndex === -1) return;
    // The list is now read at that row, wherever its end is.
    atEnd.current = false;
    virtualizer.scrollToIndex(targetIndex, { align: 'center' });
    const frame = requestAnimationFrame(() => {
      const el = viewport.current;
      const row = el?.querySelector('[data-highlighted]');
      if (el === null || row === null || row === undefined) return;
      const box = row.getBoundingClientRect();
      const pane = el.getBoundingClientRect();
      if (box.top < pane.top) el.scrollTop -= pane.top - box.top;
      else if (box.bottom > pane.bottom)
        el.scrollTop += Math.min(box.bottom - pane.bottom, box.top - pane.top);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [virtualizer, highlightNonce, targetIndex]);

  // Find scrolls to the article holding the match, opens the run it is in, and paints the matches the
  // mounted article shows. The article mounts and measures over the next frames, so this waits for text.
  const openRow = useOpenRow();
  const revealNonce = reveal === null ? null : reveal.nonce;
  useEffect(() => {
    if (reveal === null) return;
    atEnd.current = false;
    for (const id of reveal.openIds) openRow(id);
    virtualizer.scrollToIndex(reveal.articleIndex, { align: 'center' });
    let frame = 0;
    let waited = 0;
    const settle = (): void => {
      const el = viewport.current;
      if (el === null) return;
      const article = el.querySelector(`[data-index="${String(reveal.articleIndex)}"]`);
      const ranges = article === null ? [] : textRanges(article, reveal.query);
      if (ranges.length === 0 && waited < FIND_FRAMES) {
        waited += 1;
        frame = requestAnimationFrame(settle);
        return;
      }
      const active = paintMatches(ranges, reveal.rank);
      if (active === null) return;
      const box = active.getBoundingClientRect();
      const pane = el.getBoundingClientRect();
      if (box.top < pane.top || box.bottom > pane.bottom)
        el.scrollTop += box.top - pane.top - (pane.height - box.height) / 2;
    };
    frame = requestAnimationFrame(settle);
    return () => {
      cancelAnimationFrame(frame);
    };
    // A press of the find bar's keys is a new nonce; the rest of `reveal` is read as it stands then.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [virtualizer, revealNonce]);
  useEffect(
    () => () => {
      clearMatches();
    },
    [],
  );
  useEffect(() => {
    if (revealNonce === null) clearMatches();
  }, [revealNonce]);

  // A conversation opens at its newest message, as a chat does, unless Why? points elsewhere. After
  // that a new entry scrolls into view, unless the builder has scrolled up to read.
  const drawn = useRef(0);
  const pointed = highlightNonce !== undefined && targetIndex !== -1;
  useEffect(() => {
    const el = viewport.current;
    if (el === null) return;
    const opening = drawn.current === 0;
    drawn.current = entryCount;
    // A list opened at a message is not at its end, whatever its geometry says before it scrolls.
    if (opening && pointed) atEnd.current = false;
    // Not the distance from the end as it is now: the window may have shrunk since the entry was drawn.
    if ((opening && !pointed) || atEnd.current) virtualizer.scrollToEnd();
    // Only a new entry moves the list; Why? pointing elsewhere is read as it stands then.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [virtualizer, entryCount]);

  // A window that shrinks or grows, or a last message that grows (a files list arriving late), keeps
  // a reader at the end there, as a chat does; one who scrolled up to read stays where they were.
  const sizer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = viewport.current;
    const content = sizer.current;
    if (el === null || content === null) return;
    const keep = new ResizeObserver(() => {
      if (atEnd.current) virtualizer.scrollToEnd();
    });
    keep.observe(el);
    keep.observe(content);
    return () => {
      keep.disconnect();
    };
  }, [virtualizer]);

  // Only the reader takes the list off its end. A scroll event comes a frame or more after the scroll it
  // reports, and is read against the list as it is then: after the window shrank or a message grew, the
  // list's own scroll to its end, or the browser pulling the position in, is far from the end and would look
  // like a reader who had scrolled up, and nothing would bring the end back. So leaving the end takes the
  // reader's hand on the list: a wheel, a touch or a key just before, or a press still held (a scrollbar's thumb).
  const handled = useRef(Number.NEGATIVE_INFINITY);
  const held = useRef(false);
  const onReaderMoves = useCallback(() => {
    handled.current = performance.now();
  }, []);
  const onReaderHolds = useCallback((down: boolean) => {
    held.current = down;
    handled.current = performance.now();
  }, []);
  const onScroll = useCallback(() => {
    const el = viewport.current;
    if (el === null) return;
    const above = el.scrollHeight - el.scrollTop - el.clientHeight >= FOLLOW_DISTANCE;
    const byReader = held.current || performance.now() - handled.current < READER_SCROLL_MS;
    if (!above) atEnd.current = true;
    else if (byReader) atEnd.current = false;
    setAboveTail(above);
  }, []);

  // Whether the start is scrolled away, which draws a hairline under the bar above.
  const hidden = useHiddenEdges();
  const viewportRef = useMergedRef(viewport, hidden.ref);
  const reportScrolled = useListScrolled();
  const { top, bottom, left, right } = hidden.edges;
  useEffect(() => {
    onEdges?.({ top, bottom, left, right });
  }, [onEdges, top, bottom, left, right]);
  useEffect(() => {
    reportScrolled?.(hidden.edges.top);
  }, [reportScrolled, hidden.edges.top]);
  useEffect(
    () => () => {
      reportScrolled?.(false);
    },
    [reportScrolled],
  );

  const items = virtualizer.getVirtualItems();
  return (
    <Box
      style={{
        flex: 1,
        minHeight: 0,
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
      }}
      onWheel={onReaderMoves}
      onTouchMove={onReaderMoves}
      onKeyDown={onReaderMoves}
      onPointerDown={() => {
        onReaderHolds(true);
      }}
      onPointerUp={() => {
        onReaderHolds(false);
      }}
      onPointerCancel={() => {
        onReaderHolds(false);
      }}
    >
      <ScrollArea
        style={{ flex: 1, minHeight: 0 }}
        viewportRef={viewportRef}
        viewportProps={{
          tabIndex: 0,
          role: 'group',
          'aria-label': 'Messages',
          'aria-busy': busy,
          onScroll: () => {
            onScroll();
            hidden.onScroll();
          },
        }}
      >
        <div ref={sizer} style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
          <Box
            px="md"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${String(items[0]?.start ?? 0)}px)`,
            }}
          >
            {items.map((item) => {
              const article = articles[item.index];
              if (article === undefined) return null;
              return (
                // The spacing is part of the article, so the virtualizer measures it too.
                <Box
                  key={item.key}
                  ref={virtualizer.measureElement}
                  data-index={item.index}
                  pt={article.speaker === 'builder' ? 20 : item.index === 0 ? 'md' : 0}
                  pb={articles[item.index + 1]?.continued === true ? 0 : 'md'}
                >
                  <Article
                    article={article}
                    marked={marked}
                    loadFull={loadFull}
                    onAllow={onAllow}
                    agentLabel={agentLabel}
                  />
                </Box>
              );
            })}
          </Box>
        </div>
      </ScrollArea>
      {aboveTail && (
        <Button
          size="compact-sm"
          variant="default"
          leftSection={<IconArrowDown size={14} stroke={1.5} />}
          pos="absolute"
          bottom={12}
          left="50%"
          style={{ transform: 'translateX(-50%)' }}
          onClick={() => {
            virtualizer.scrollToEnd();
          }}
        >
          Jump to Latest
        </Button>
      )}
    </Box>
  );
}

interface ArticleProps {
  readonly article: ConversationArticle;
  readonly marked: ReadonlySet<string>;
  readonly loadFull: LoadFull | undefined;
  readonly onAllow: ((call: ToolCallView) => void) | undefined;
  readonly agentLabel: string;
}

/** One message: a hidden heading saying who speaks, then its rows. */
function Article({ article, marked, loadFull, onAllow, agentLabel }: ArticleProps) {
  const heading = useId();
  return (
    <article aria-labelledby={heading}>
      <VisuallyHidden {...{ [FIND_SKIP_ATTRIBUTE]: true }}>
        <h2 id={heading}>
          {article.speaker === 'builder'
            ? 'You'
            : article.continued
              ? `${agentLabel}, continued`
              : agentLabel}
        </h2>
      </VisuallyHidden>
      <Rows rows={article.rows} marked={marked} loadFull={loadFull} onAllow={onAllow} />
    </article>
  );
}

/** The rows in order, each with its spacing and, when Why? points at it, its highlight. */
function Rows({
  rows,
  marked,
  loadFull,
  onAllow,
}: {
  readonly rows: readonly ConversationRow[];
  readonly marked: ReadonlySet<string>;
  readonly loadFull: LoadFull | undefined;
  readonly onAllow: ((call: ToolCallView) => void) | undefined;
}) {
  return rows.map((row, i) => {
    const highlighted = idsOf(row).some((id) => marked.has(id));
    return (
      <Box
        key={rowId(row)}
        mt={gapAbove(rows[i - 1], row)}
        {...{ [MESSAGE_ATTRIBUTE]: rowId(row) }}
        {...(highlighted ? { 'data-highlighted': true } : {})}
        style={
          highlighted
            ? {
                // Plainly marked: the messages a Plan row came from, tinted and ruled in the accent.
                background: 'var(--mantine-primary-color-light)',
                boxShadow: 'inset 2px 0 0 var(--mantine-primary-color-filled)',
                borderRadius: 'var(--mantine-radius-sm)',
                margin: '0 calc(var(--mantine-spacing-xs) * -1)',
                padding: '0 var(--mantine-spacing-xs)',
              }
            : undefined
        }
      >
        <RowView row={row} marked={marked} loadFull={loadFull} onAllow={onAllow} />
      </Box>
    );
  });
}

function RowView({
  row,
  marked,
  loadFull,
  onAllow,
}: {
  readonly row: ConversationRow;
  readonly marked: ReadonlySet<string>;
  readonly loadFull: LoadFull | undefined;
  readonly onAllow: ((call: ToolCallView) => void) | undefined;
}) {
  const load = loadFull === undefined ? {} : { loadFull };
  switch (row.kind) {
    case 'entry':
      return <ConversationEntryView entry={row.entry} />;
    case 'tool':
      return (
        <ToolCallCard
          entry={row.entry}
          nested={row.nested}
          {...load}
          {...(onAllow === undefined ? {} : { onAllow })}
        />
      );
    case 'tool_group':
      return <ToolGroupRow entries={row.entries} />;
    case 'edit_group':
      return <EditGroupRow entries={row.entries} {...load} />;
    case 'work':
      return (
        <WorkRow
          id={row.id}
          steps={row.steps}
          failed={row.failed}
          // A Why? that points into the run opens it, so the marked row is there to be seen.
          defaultOpen={idsOf(row).some((id) => marked.has(id))}
        >
          <Rows rows={row.rows} marked={marked} loadFull={loadFull} onAllow={onAllow} />
        </WorkRow>
      );
  }
}
