import { RailSection, railSectionForPath } from '../shell/rail-items';

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** Whether this entry shows the section's list; absent leaves it to the address. */
    phoneList?: boolean;
    /** Whether this entry shows More, the phone's other sections. */
    phoneMore?: boolean;
  }
}

/** What an address says of where the phone is. */
export interface PhonePlace {
  readonly pathname: string;
  readonly search: Readonly<Record<string, unknown>>;
  readonly state: { readonly phoneList?: boolean | undefined };
}

/**
 * The sections whose list is a page of its own on the phone, with what a row opens a page after it. The
 * Workbench's panel is a pass's queue, a help to the page being worked on, so it opens on the page.
 */
const LIST_FIRST: ReadonlySet<RailSection> = new Set([
  RailSection.Sessions,
  RailSection.Inbox,
  RailSection.Radar,
  RailSection.Settings,
]);

export function isListFirst(pathname: string): boolean {
  const section = railSectionForPath(pathname);
  return section !== null && LIST_FIRST.has(section);
}

/**
 * Whether a page is opened from another page of its section, not only from the section's list: a session's plan, or a
 * report's topic. Back there goes to the page it was opened from.
 */
export function opensFromPage(pathname: string): boolean {
  return (
    pathname.startsWith('/sessions/record/') || railSectionForPath(pathname) === RailSection.Radar
  );
}

/**
 * Whether an address shows its section's list rather than what a row opens. The history entry says so when the
 * address can't (an Inbox card has none of its own); otherwise a session, a report or a settings page in the
 * address is that page, and the bare section is its list.
 */
export function showsList({ pathname, search, state }: PhonePlace): boolean {
  if (state.phoneList !== undefined) return state.phoneList;
  // A task's drawer slides in over the page, so the list would cover it.
  if (search['task'] !== undefined) return false;
  const section = railSectionForPath(pathname);
  if (section === RailSection.Sessions)
    return (
      pathname === '/sessions' && search['chat'] === undefined && search['fresh'] === undefined
    );
  if (section === RailSection.Radar) return pathname === '/radar';
  return section === RailSection.Inbox;
}
