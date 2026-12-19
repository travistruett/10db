import type { LinearIssueRow } from '@10db/contracts';

/** What the filters of the list ask for; an empty string is "any". */
export interface IssueFilters {
  readonly query: string;
  readonly milestone: string;
  /** `todo` is Backlog and Todo; `all` is every open status; otherwise a status name. */
  readonly status: string;
  /** A label name, or `hide:` and a label name to leave out the issues that carry it. */
  readonly label: string;
  /** `me` is the key's owner, `none` is unassigned, otherwise a name. */
  readonly assignee: string;
}

export const EMPTY_FILTERS: IssueFilters = {
  query: '',
  milestone: '',
  status: 'todo',
  label: '',
  assignee: '',
};

export const HIDE_LABEL = 'hide:';
export const STATUS_TODO = 'todo';
export const STATUS_ALL = 'all';
const TODO_TYPES: ReadonlySet<string> = new Set(['backlog', 'unstarted']);

const KEY = /^[a-z][a-z0-9]*-\d+$/iu;

/** The issue keys a search names when it is only keys (one, or several pasted), else null. */
function keysOf(query: string): ReadonlySet<string> | null {
  const parts = query
    .split(/[\s,;]+/u)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0 || !parts.every((part) => KEY.test(part))) return null;
  return new Set(parts.map((part) => part.toUpperCase()));
}

function matches(issue: LinearIssueRow, filters: IssueFilters, keys: ReadonlySet<string> | null) {
  // A pasted key always shows: it overrides every filter.
  if (keys !== null) return keys.has(issue.key.toUpperCase());
  if (filters.query.trim() !== '') {
    const text = `${issue.key} ${issue.title}`.toLowerCase();
    if (!text.includes(filters.query.trim().toLowerCase())) return false;
  }
  if (filters.milestone !== '' && (issue.milestone?.name ?? '') !== filters.milestone) return false;
  if (filters.status === STATUS_TODO) {
    if (!TODO_TYPES.has(issue.status.type)) return false;
  } else if (filters.status !== STATUS_ALL && issue.status.name !== filters.status) return false;
  if (filters.label.startsWith(HIDE_LABEL)) {
    if (issue.labels.includes(filters.label.slice(HIDE_LABEL.length))) return false;
  } else if (filters.label !== '' && !issue.labels.includes(filters.label)) return false;
  if (filters.assignee === 'me') return issue.assignedToKeyOwner;
  if (filters.assignee === 'none') return issue.assignee === null;
  if (filters.assignee !== '' && issue.assignee?.name !== filters.assignee) return false;
  return true;
}

export function filterIssues(
  issues: readonly LinearIssueRow[],
  filters: IssueFilters,
): LinearIssueRow[] {
  const keys = keysOf(filters.query);
  return issues.filter((issue) => matches(issue, filters, keys));
}

/** A heading of the list, and the rows under it. */
export interface IssueGroup {
  readonly key: string;
  readonly heading: string;
  readonly rows: readonly LinearIssueRow[];
}

const NO_MILESTONE = 'No milestone';
const NO_PROJECT = 'No project';

/**
 * The rows grouped by milestone, or by project then milestone when the list spans more than one project. The heading
 * reads the same way either way: the milestone, with its project in front when there are several.
 */
export function groupIssues(issues: readonly LinearIssueRow[]): IssueGroup[] {
  const projects = new Set(issues.map((issue) => issue.project?.id ?? ''));
  const several = projects.size > 1;
  const groups = new Map<string, { heading: string; rows: LinearIssueRow[]; order: string }>();
  for (const issue of issues) {
    const project = issue.project?.name ?? NO_PROJECT;
    const milestone = issue.milestone?.name ?? NO_MILESTONE;
    const key = `${issue.project?.id ?? ''}\u0000${issue.milestone?.id ?? ''}`;
    const found = groups.get(key);
    if (found) found.rows.push(issue);
    else
      groups.set(key, {
        heading: several ? `${project} › ${milestone}` : milestone,
        rows: [issue],
        order: several ? `${project}\u0000${milestone}` : milestone,
      });
  }
  return [...groups.entries()]
    .toSorted(([, a], [, b]) => {
      // A group with no milestone comes last; the others by name.
      const noneA = a.heading.endsWith(NO_MILESTONE) ? 1 : 0;
      const noneB = b.heading.endsWith(NO_MILESTONE) ? 1 : 0;
      return noneA - noneB || a.order.localeCompare(b.order);
    })
    .map(([key, group]) => ({ key, heading: group.heading, rows: group.rows }));
}

/** An issue the builder can tick: it is not already a task. */
export const tickable = (issue: LinearIssueRow): boolean => issue.taskId === null;

/**
 * The rows a group's box ticks: not those already on the Board, and not a parent whose open sub-issues are in the
 * list, since ticking those brings the parent's work in twice.
 */
export function groupTickable(
  group: IssueGroup,
  listed: readonly LinearIssueRow[],
): LinearIssueRow[] {
  const parents = new Set(
    listed.flatMap((issue) => (issue.parentKey === null ? [] : [issue.parentKey])),
  );
  return group.rows.filter((issue) => tickable(issue) && !parents.has(issue.key));
}

export interface FilterChoices {
  readonly milestones: readonly string[];
  readonly statuses: readonly string[];
  readonly labels: readonly string[];
  readonly assignees: readonly string[];
}

export function choicesOf(issues: readonly LinearIssueRow[]): FilterChoices {
  const names = (values: readonly (string | null | undefined)[]) =>
    [
      ...new Set(values.filter((v): v is string => v !== null && v !== undefined && v !== '')),
    ].toSorted((a, b) => a.localeCompare(b));
  return {
    milestones: names(issues.map((i) => i.milestone?.name)),
    statuses: names(issues.map((i) => i.status.name)),
    labels: names(issues.flatMap((i) => i.labels)),
    assignees: names(issues.map((i) => i.assignee?.name)),
  };
}

/** How many ticked issues the current filter hides. */
export function hiddenSelected(
  selected: ReadonlySet<string>,
  visible: readonly LinearIssueRow[],
): number {
  const shown = new Set(visible.map((issue) => issue.id));
  let hidden = 0;
  for (const id of selected) if (!shown.has(id)) hidden += 1;
  return hidden;
}

/** A criterion's text without Markdown marks: emphasis and code marks go, and a link keeps its words. */
export function withoutMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/[*_`]+/gu, (marks) => (marks.length === 1 && marks === '_' ? marks : ''))
    .replace(/\s+/gu, ' ')
    .trim();
}
