import { WorkPlace } from '@10db/contracts';
import { TabState, tabWords, type TabDetail } from './tab-state';

/** The mark at a row's right; each has a shape of its own, so none is told by colour alone. */
export const RowMark = {
  Working: 'working',
  NeedsYou: 'needs_you',
  Error: 'error',
  Paused: 'paused',
  PullRequest: 'pull_request',
  Merged: 'merged',
  /** The session's Plan has rows waiting for Accept. */
  PlanWaiting: 'plan_waiting',
} as const;
export type RowMark = (typeof RowMark)[keyof typeof RowMark];

export interface RowStateInput {
  /** What the session's conversation and open cards say (`tabState`). */
  readonly tab: TabState;
  /** Null while the session is only reading. */
  readonly place: WorkPlace | null;
  /** The pull request's state, known only for the session on screen. */
  readonly pullRequest: 'open' | 'merged' | null;
  /** How many of the session's Plan's rows wait for Accept. */
  readonly planWaiting?: number;
  /** How many of the session's subagents still run, with or without a turn. */
  readonly subagents?: number;
}

export interface RowState {
  readonly mark: RowMark | null;
  /** The title is in weight 600: a reply the builder has not seen. */
  readonly bold: boolean;
  /** The title is dimmed: the session is in the builder's terminal. */
  readonly dim: boolean;
  /** What a screen reader says after the title; empty when the row shows nothing. */
  readonly spoken: string;
}

/**
 * What a panel row shows: the first mark that holds. A card to answer, a
 * choice of where to work or an error comes before a spinner, since the builder is needed and the spinner
 * would hide it; then a turn or a move, a subagent that outlives its turn, an open pull request, a merged
 * one, a Plan waiting for Accept and an unseen reply. An unseen reply's title stays bold under a
 * subagent's spinner and a waiting Plan.
 */
export function rowState(input: RowStateInput, detail: TabDetail = {}): RowState {
  const { tab, place, pullRequest, planWaiting = 0, subagents = 0 } = input;
  const said = tabWords(tab, detail);
  const base = { bold: false, dim: tab === TabState.InTerminal };
  if (place === WorkPlace.Choosing && tab !== TabState.Error)
    return { ...base, mark: RowMark.NeedsYou, spoken: 'needs you: choose where it works' };
  if (tab === TabState.NeedsYou) return { ...base, mark: RowMark.NeedsYou, spoken: said };
  if (tab === TabState.Error) return { ...base, mark: RowMark.Error, spoken: said };
  if (tab === TabState.Paused) return { ...base, mark: RowMark.Paused, spoken: said };
  if (place === WorkPlace.Moving)
    return { ...base, mark: RowMark.Working, spoken: 'moving to a new branch' };
  if (tab === TabState.Working) return { ...base, mark: RowMark.Working, spoken: said };
  if (subagents > 0) {
    const running =
      subagents === 1 ? 'a subagent is running' : `${String(subagents)} subagents are running`;
    return {
      ...base,
      mark: RowMark.Working,
      bold: tab === TabState.NewReply,
      spoken: [said, running].filter((part) => part !== '').join(', '),
    };
  }
  if (pullRequest === 'open')
    return { ...base, mark: RowMark.PullRequest, spoken: 'pull request open' };
  if (pullRequest === 'merged') return { ...base, mark: RowMark.Merged, spoken: 'merged' };
  if (planWaiting > 0) {
    const waiting = `plan: ${String(planWaiting)} ${planWaiting === 1 ? 'row waits' : 'rows wait'} for Accept`;
    return {
      ...base,
      mark: RowMark.PlanWaiting,
      bold: tab === TabState.NewReply,
      spoken: tab === TabState.NewReply ? `${said}, ${waiting}` : waiting,
    };
  }
  if (tab === TabState.NewReply) return { ...base, mark: null, bold: true, spoken: said };
  return { ...base, mark: null, spoken: said };
}

/** The marks, the most urgent first: the order `rowState` looks for them in. */
const URGENCY: readonly RowMark[] = [
  RowMark.NeedsYou,
  RowMark.Error,
  RowMark.Paused,
  RowMark.Working,
  RowMark.PullRequest,
  RowMark.Merged,
  RowMark.PlanWaiting,
];

/** What a folded session's row shows: its own state, with the most urgent mark among it and those `inside` it. */
export function foldedState(own: RowState, inside: readonly RowState[]): RowState {
  if (inside.length === 0) return own;
  const all = [own, ...inside];
  const mark = URGENCY.find((urgent) => all.some((state) => state.mark === urgent)) ?? null;
  const from = mark === null ? own : (all.find((state) => state.mark === mark) ?? own);
  return {
    ...own,
    mark,
    bold: all.some((state) => state.bold),
    spoken: [
      own.spoken,
      `${String(inside.length)} nested`,
      ...(from === own ? [] : [`one ${from.spoken}`]),
    ]
      .filter((part) => part !== '')
      .join(', '),
  };
}
