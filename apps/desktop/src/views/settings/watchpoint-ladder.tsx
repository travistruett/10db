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
}

/**
 * The ladder, quietest first. The control's options, the line under it, the column's help card and the drawer all
 * read this one list, so a rung added between two others is one entry here.
 */
export const LADDER: readonly LadderRung[] = [
  {
    value: WatchpointLoudness.Show,
    label: 'Show',
    gets: 'Listed in Updates and shown in the task.',
  },
  {
    value: WatchpointLoudness.Review,
    label: 'Review',
    gets: 'A fresh reviewer checks it first. Updates leads with any concern.',
  },
  {
    value: WatchpointLoudness.Hold,
    label: 'Hold',
    gets: 'A card in Decisions, and the merge waits for your answer.',
  },
];

/** The project page's extra choice for one of yours: not watched there. */
export const OFF_RUNG = {
  label: 'Off',
  gets: (project: string): string => `Not watched in ${project}.`,
} as const;

export function rungOf(loudness: WatchpointLoudness): LadderRung | undefined {
  return LADDER.find((r) => r.value === loudness);
}
