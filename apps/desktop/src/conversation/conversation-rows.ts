import type { ConversationEntry, ToolEntry } from './entry';
import { isRunning } from './subagent-run';

// How entries become rows: consecutive reads and searches fold into one row, as do consecutive
// edits, and a subagent's calls sit under it, a nested subagent's calls under the outermost one. A
// call whose parent isn't in the list stays at the top level, so nothing is dropped.

export type ConversationRow =
  | { readonly kind: 'entry'; readonly entry: ConversationEntry }
  | { readonly kind: 'tool'; readonly entry: ToolEntry; readonly nested: readonly ToolEntry[] }
  | { readonly kind: 'tool_group'; readonly id: string; readonly entries: readonly ToolEntry[] }
  | { readonly kind: 'edit_group'; readonly id: string; readonly entries: readonly ToolEntry[] }
  /** A run of the agent's work: closed until the builder opens it (see `collapseWork`). */
  | {
      readonly kind: 'work';
      readonly id: string;
      readonly rows: readonly ConversationRow[];
      /** The tool calls inside, counting a subagent's. */
      readonly steps: number;
      readonly failed: number;
      /** The turn is still going and no reply follows the run: it counts up as it grows. */
      readonly live: boolean;
      /** The step a live run ended with, shown under its closed row until something follows it; else null. */
      readonly newest: ConversationRow | null;
    };

type Fold = 'tool_group' | 'edit_group';

/**
 * The run `entry` folds into, if any. A call that failed or was denied never folds: its own row
 * says so, where a fold would count it as one more file read or edited.
 */
function foldOf(entry: ToolEntry): Fold | null {
  if (entry.call.status !== 'done' && entry.call.status !== 'running') return null;
  switch (entry.call.kind) {
    case 'read':
    case 'search':
      return 'tool_group';
    case 'edit':
      return 'edit_group';
    case 'command':
    case 'mcp':
    case 'subagent':
    case 'web':
    case 'other':
      return null;
  }
}

/** The rows `entries` draw as, in order. */
export function conversationRows(
  entries: readonly ConversationEntry[],
): readonly ConversationRow[] {
  // A call names its parent by the parent call's id, never by the id of the entry that draws it.
  const parentOf = new Map(
    entries.flatMap((e) =>
      e.kind === 'tool' && e.call.kind === 'subagent'
        ? [[e.call.id, e.call.parentId] as const]
        : [],
    ),
  );
  /** The top-level subagent `id` sits under, following parents; a cycle stops at its first repeat. */
  const rootOf = (id: string): string => {
    const seen = new Set<string>();
    let root = id;
    for (let up = parentOf.get(root); up != null && parentOf.has(up) && !seen.has(up);) {
      seen.add(root);
      root = up;
      up = parentOf.get(root);
    }
    return root;
  };
  const nested = new Map<string, ToolEntry[]>();
  const top: ConversationEntry[] = [];
  for (const entry of entries) {
    const parent = entry.kind === 'tool' ? entry.call.parentId : null;
    const root = parent !== null && parentOf.has(parent) ? rootOf(parent) : null;
    if (entry.kind === 'tool' && root !== null && root !== entry.call.id) {
      const children = nested.get(root) ?? [];
      children.push(entry);
      nested.set(root, children);
    } else top.push(entry);
  }

  const rows: ConversationRow[] = [];
  /** The run of foldable calls not yet closed into a row. */
  const open: { fold: Fold | null; entries: ToolEntry[] } = { fold: null, entries: [] };
  const close = () => {
    const [first] = open.entries;
    if (open.fold !== null && first !== undefined)
      rows.push(
        open.entries.length === 1
          ? { kind: 'tool', entry: first, nested: [] }
          : { kind: open.fold, id: first.id, entries: open.entries },
      );
    open.fold = null;
    open.entries = [];
  };
  for (const entry of top) {
    const fold = entry.kind === 'tool' ? foldOf(entry) : null;
    if (entry.kind === 'tool' && fold !== null) {
      if (open.fold !== fold) close();
      open.fold = fold;
      open.entries.push(entry);
      continue;
    }
    close();
    rows.push(
      entry.kind === 'tool'
        ? { kind: 'tool', entry, nested: nested.get(entry.call.id) ?? [] }
        : { kind: 'entry', entry },
    );
  }
  close();
  return rows;
}

/**
 * A call that ended, well or not: it folds into the run. A failed call says "failed" on its own row and the run
 * counts it; a denied one, which needs the builder, stays out, and so does a subagent that still runs after
 * its call returned.
 */
function settled(entry: ToolEntry): boolean {
  return (entry.call.status === 'done' || entry.call.status === 'failed') && !isRunning(entry.call);
}

/**
 * Whether the row is the agent's settled work: reasoning, and a call that ended. A running call stays
 * out of the fold, so what the agent is doing now is always in view.
 */
function isWork(row: ConversationRow): boolean {
  switch (row.kind) {
    case 'entry':
      return row.entry.kind === 'reasoning';
    case 'tool':
      return settled(row.entry) && row.nested.every(settled);
    case 'tool_group':
    case 'edit_group':
      return row.entries.every(settled);
    case 'work':
      return false;
  }
}

const failedIn = (entries: readonly ToolEntry[]): number =>
  entries.filter((entry) => entry.call.status === 'failed').length;

function failedOf(row: ConversationRow): number {
  switch (row.kind) {
    case 'entry':
      return 0;
    case 'tool':
      return failedIn([row.entry, ...row.nested]);
    case 'tool_group':
    case 'edit_group':
      return failedIn(row.entries);
    case 'work':
      return row.failed;
  }
}

function stepsOf(row: ConversationRow): number {
  switch (row.kind) {
    case 'entry':
      return 0;
    case 'tool':
      return 1 + row.nested.length;
    case 'tool_group':
    case 'edit_group':
      return row.entries.length;
    case 'work':
      return row.steps;
  }
}

/**
 * Each run of consecutive work rows becomes one row. The live run of a turn that is running also names its
 * newest step, so one line says what the agent is doing however long the run gets. The replies and what needs the builder (a denied call, a notice, a screen's own row) stay in
 * view among them; a failed call folds, counted. Every screen that draws a conversation gets it, so a
 * long turn reads as the messages between builder and agent with the work behind a click.
 */
export function collapseWork(
  rows: readonly ConversationRow[],
  working = false,
): readonly ConversationRow[] {
  const out: ConversationRow[] = [];
  let run: ConversationRow[] = [];
  const close = () => {
    const [first] = run;
    if (first !== undefined)
      out.push({
        kind: 'work',
        // Named after its first row, so its state follows it, but never that row's own id: the two
        // keep separate open states, and opening the row inside must not close the run around it.
        id: `work:${rowId(first)}`,
        rows: run,
        steps: run.reduce((sum, row) => sum + stepsOf(row), 0),
        failed: run.reduce((sum, row) => sum + failedOf(row), 0),
        live: false,
        newest: null,
      });
    run = [];
  };
  for (const row of rows) {
    if (isWork(row)) run.push(row);
    else {
      close();
      out.push(row);
    }
  }
  close();
  return working ? withLiveRun(out) : out;
}

/**
 * Whether the row ends the turn's work before it: a message either side wrote, a divider, or a screen's
 * own row closing a turn (the Workbench's `turn-<id>` rows).
 */
function endsRun(row: ConversationRow): boolean {
  if (row.kind !== 'entry') return false;
  switch (row.entry.kind) {
    case 'reply':
    case 'builder':
    case 'divider':
      return true;
    case 'custom':
      return row.entry.id.startsWith('turn-');
    case 'reasoning':
    case 'tool':
    case 'notice':
    case 'turn_length':
      return false;
  }
}

/** Marks the run after the last row that ends one: what the agent is doing in the turn now. */
function withLiveRun(rows: readonly ConversationRow[]): readonly ConversationRow[] {
  const spoke = rows.findLastIndex(endsRun);
  return rows.map((row, i) =>
    row.kind === 'work' && i > spoke
      ? { ...row, live: true, newest: i === rows.length - 1 ? (row.rows.at(-1) ?? null) : null }
      : row,
  );
}

/** The ids of the entries a row draws, those inside it too. */
export function idsOf(row: ConversationRow): readonly string[] {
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

/** A group's key in the row state, apart from its first call's own. */
export const groupKey = (entries: readonly ToolEntry[]): string => `${entries[0]?.id ?? ''}\0group`;

/**
 * The innermost row drawing entry `id`, with the row state keys of what is closed around it,
 * outermost first: runs of work, then a fold or the subagent's row. A subagent's row opens by its
 * call's id.
 */
export function rowHolding(
  rows: readonly ConversationRow[],
  id: string,
): { readonly row: ConversationRow; readonly openIds: readonly string[] } | null {
  for (const row of rows) {
    if (!idsOf(row).includes(id)) continue;
    switch (row.kind) {
      case 'work': {
        const inner = rowHolding(row.rows, id);
        return inner === null ? null : { row: inner.row, openIds: [row.id, ...inner.openIds] };
      }
      case 'tool_group':
      case 'edit_group':
        return { row, openIds: [groupKey(row.entries)] };
      case 'tool':
        return { row, openIds: row.entry.id === id ? [] : [row.entry.call.id] };
      case 'entry':
        return { row, openIds: [] };
    }
  }
  return null;
}

/**
 * The most rows one article draws. A longer turn is windowed in parts, each a virtual item of its own,
 * so a turn of thousands of rows never mounts whole.
 */
export const ARTICLE_ROWS = 40;

/** One message as a screen reader meets it: the builder's, or the agent's turn up to the next. */
export interface ConversationArticle {
  /** Its first row's id. */
  readonly id: string;
  readonly speaker: 'builder' | 'agent';
  readonly rows: readonly ConversationRow[];
  /** A later part of a long turn: the turn's first part holds its start. */
  readonly continued: boolean;
}

/** A row's id: its entry's, or its group's. */
export function rowId(row: ConversationRow): string {
  switch (row.kind) {
    case 'entry':
    case 'tool':
      return row.entry.id;
    case 'tool_group':
    case 'edit_group':
    case 'work':
      return row.id;
  }
}

/**
 * The articles `rows` draw as: each builder message is one, and every other row joins the agent's
 * article that runs from the last builder message to the next, in parts of at most `ARTICLE_ROWS`.
 */
export function conversationArticles(
  rows: readonly ConversationRow[],
): readonly ConversationArticle[] {
  const out: {
    id: string;
    speaker: 'builder' | 'agent';
    rows: ConversationRow[];
    continued: boolean;
  }[] = [];
  for (const row of rows) {
    if (row.kind === 'entry' && row.entry.kind === 'builder') {
      out.push({ id: row.entry.id, speaker: 'builder', rows: [row], continued: false });
      continue;
    }
    const last = out.at(-1);
    if (last?.speaker === 'agent' && last.rows.length < ARTICLE_ROWS) last.rows.push(row);
    else
      out.push({
        id: rowId(row),
        speaker: 'agent',
        rows: [row],
        continued: last?.speaker === 'agent',
      });
  }
  return out;
}
