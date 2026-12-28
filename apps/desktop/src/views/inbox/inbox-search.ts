import {
  InboxKind,
  InboxListState,
  InboxOutcome,
  ProjectId,
  InboxPageQuery,
  TaskId,
} from '@10db/contracts';
import { z } from 'zod';
import type { InboxList } from '../../daemon/inbox-queries';

/** The Inbox's three lists: what waits on the builder, what they asked to be told of, and what is over. */
export const InboxTab = {
  Decisions: 'decisions',
  Updates: 'updates',
  Resolved: 'resolved',
} as const;
export type InboxTab = (typeof InboxTab)[keyof typeof InboxTab];

/** How far back Resolved reaches; each preset is a local midnight, so a query key holds all day. */
export const InboxSince = { Day: 'day', Week: 'week', Month: 'month' } as const;
export type InboxSince = (typeof InboxSince)[keyof typeof InboxSince];

const DAYS_BACK: Record<InboxSince, number> = { day: 0, week: 6, month: 29 };

/**
 * The history state of an entry that opens the Inbox on the row `rememberSelected` just named. A card has no address of
 * its own, and the phone shows the bare address as its list.
 */
export const ON_CARD = { phoneList: false } as const;

export interface InboxSearch {
  readonly state?: InboxTab;
  readonly q?: string;
  readonly project?: ProjectId;
  readonly kind?: InboxKind;
  readonly outcome?: InboxOutcome;
  readonly since?: InboxSince;
  /** The task whose drawer is open over the Inbox (View Task). */
  readonly task?: TaskId;
}

/** Each key on its own, so one that does not parse is dropped and the rest stay. */
const InboxSearchKeys = z.object({
  state: z.enum(InboxTab).optional().catch(undefined),
  // Whatever the daemon would refuse is dropped here, so the URL never makes the list fail to load.
  q: z
    .string()
    .refine((text) => InboxPageQuery.shape.q.safeParse(text).success)
    .optional()
    .catch(undefined),
  project: ProjectId.optional().catch(undefined),
  kind: z.enum(InboxKind).optional().catch(undefined),
  outcome: z.enum(InboxOutcome).optional().catch(undefined),
  since: z.enum(InboxSince).optional().catch(undefined),
  task: TaskId.optional().catch(undefined),
});

/** The URL's search, narrowed to the keys the Inbox reads; each is kept only when it parses. */
export function inboxSearch(search: Record<string, unknown>): InboxSearch {
  const parsed = InboxSearchKeys.parse(search);
  return Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined));
}

/** The query a search asks of a list of cards, leaving out a filter its list does not use. */
export function inboxList(search: InboxSearch, now: Date): InboxList {
  const resolved = search.state === InboxTab.Resolved;
  const list: {
    -readonly [K in keyof InboxList]: InboxList[K];
  } = { state: resolved ? InboxListState.Resolved : InboxListState.Open };
  if (search.q !== undefined) list.q = search.q;
  if (search.project !== undefined) list.project = search.project;
  if (search.kind !== undefined) list.kind = search.kind;
  if (resolved) {
    if (search.outcome !== undefined) list.outcome = search.outcome;
    if (search.since !== undefined) {
      const from = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - DAYS_BACK[search.since],
      );
      list.since = from.toISOString() satisfies NonNullable<InboxPageQuery['since']>;
    }
  }
  return list;
}

/** The filters the search's list uses and has set. An update has no kind of card, so only a project narrows them. */
function filters(search: InboxSearch): string[] {
  if (search.state === InboxTab.Updates) return search.project === undefined ? [] : ['project'];
  return Object.keys(inboxList(search, new Date())).filter((key) => key !== 'state' && key !== 'q');
}

/** The search with another tab: Decisions is the default, so it leaves no key. */
export function withTab(search: InboxSearch, tab: InboxTab): InboxSearch {
  return inboxSearch({ ...search, state: tab === InboxTab.Decisions ? undefined : tab });
}

/** The search with one key set, or removed when `value` is null. */
export function withFilter<K extends 'q' | 'project' | 'kind' | 'outcome' | 'since'>(
  search: InboxSearch,
  key: K,
  value: InboxSearch[K] | null,
): InboxSearch {
  return inboxSearch({ ...search, [key]: value ?? undefined });
}

/** Whether a filter the search's list uses is set; the search text is not a filter. */
export function filtersSet(search: InboxSearch): boolean {
  return filters(search).length > 0;
}

/** Whether the list is narrowed by the search text or a filter it uses. */
export function narrowed(search: InboxSearch): boolean {
  return search.q !== undefined || filtersSet(search);
}

/** The search with its filters removed; the state and the search text stay. */
export function withoutFilters(search: InboxSearch): InboxSearch {
  return inboxSearch({ state: search.state, q: search.q });
}

export function withoutQuery(search: InboxSearch): InboxSearch {
  return withFilter(search, 'q', null);
}

/** The search with no task's drawer open. */
export function withoutTask(search: InboxSearch): InboxSearch {
  return inboxSearch({ ...search, task: undefined });
}

let last: InboxSearch = {};

/** The Inbox's search as the builder left it, so the rail's Inbox opens where it was. */
export const lastInboxSearch = {
  get: (): InboxSearch => last,
  set: (search: InboxSearch): void => {
    last = search;
  },
};

interface TabMemory {
  selected: string | null;
  scrollTop: number;
}

const memory: Record<InboxTab, TabMemory> = {
  decisions: { selected: null, scrollTop: 0 },
  updates: { selected: null, scrollTop: 0 },
  resolved: { selected: null, scrollTop: 0 },
};

/** A tab's selected row key and list scroll, kept across switching tabs and leaving the page. */
export const inboxTabMemory = (tab: InboxTab): TabMemory => memory[tab];

export function rememberSelected(tab: InboxTab, selected: string | null): void {
  memory[tab].selected = selected;
}

export function rememberScroll(tab: InboxTab, scrollTop: number): void {
  memory[tab].scrollTop = scrollTop;
}
