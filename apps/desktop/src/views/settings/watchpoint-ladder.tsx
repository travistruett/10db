import { WatchpointLoudness } from '@10db/contracts';

/**
 * One rung of the ladder: the control's name for it, what the builder gets when a change matches, and how far up the
 * ladder it is (more bars, more of the builder's attention).
 */
export interface LadderRung {
  readonly value: WatchpointLoudness;
  readonly label: string;
  /** What the builder gets, in one short sentence: the dropdown's line and the line under the control. */
  readonly gets: string;
  /** How far up the ladder it is: 1 for Show to 4 for Hold. */
  readonly level: number;
}

/**
 * The ladder, quietest first. The control's options, the line under it, the column's help card and the drawer all
 * read this one list, so a rung added between two others is one entry here.
 */
export const LADDER: readonly LadderRung[] = [
  {
    value: WatchpointLoudness.Show,
    label: 'Show',
    gets: 'Shown in the task and Activity. No card.',
    level: 1,
  },
  {
    value: WatchpointLoudness.Review,
    label: 'Review',
    gets: 'A fresh reviewer checks it. You get a card only if it doubts.',
    level: 2,
  },
  {
    value: WatchpointLoudness.Ask,
    label: 'Ask',
    gets: 'A card in your Inbox. The task doesn’t wait for it.',
    level: 3,
  },
  {
    value: WatchpointLoudness.Hold,
    label: 'Hold',
    gets: 'A card in your Inbox, and the merge waits for your answer.',
    level: 4,
  },
];

/** The project page's extra choice for one of yours: not watched there. */
export const OFF_RUNG = {
  label: 'Off',
  gets: (project: string): string => `Not watched in ${project}.`,
  level: 0,
} as const;

export function rungOf(loudness: WatchpointLoudness): LadderRung | undefined {
  return LADDER.find((r) => r.value === loudness);
}
