import { WatchpointLoudness, type WatchpointCostDto } from '@10db/contracts';
import { Stack, Switch, Text } from '@mantine/core';
import {
  IconAntennaBars2,
  IconAntennaBars3,
  IconAntennaBars4,
  IconAntennaBars5,
  IconAntennaBarsOff,
  type Icon,
} from '@tabler/icons-react';

/**
 * One rung of the ladder: the control's name for it, what the builder gets when a change matches, and the mark that
 * shows how far up the ladder it is (more bars, more of the builder's attention).
 */
export interface LadderRung {
  readonly value: WatchpointLoudness;
  readonly label: string;
  /** What the builder gets, in one short sentence: the dropdown's line and the line under the control. */
  readonly gets: string;
  readonly mark: Icon;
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
    mark: IconAntennaBars2,
  },
  {
    value: WatchpointLoudness.Review,
    label: 'Review',
    gets: 'A fresh reviewer checks it. You get a card only if it doubts.',
    mark: IconAntennaBars3,
  },
  {
    value: WatchpointLoudness.Ask,
    label: 'Ask',
    gets: 'A card in your Inbox. The task doesn’t wait for it.',
    mark: IconAntennaBars4,
  },
  {
    value: WatchpointLoudness.Hold,
    label: 'Hold',
    gets: 'A card in your Inbox, and the merge waits for your answer.',
    mark: IconAntennaBars5,
  },
];

/** The project page's extra choice for one of yours: not watched there. */
export const OFF_RUNG = {
  label: 'Off',
  gets: (project: string): string => `Not watched in ${project}.`,
  mark: IconAntennaBarsOff,
} as const;

export function rungOf(loudness: WatchpointLoudness): LadderRung | undefined {
  return LADDER.find((r) => r.value === loudness);
}

/**
 * The last 14 days' cards, in a phrase: "81 cards in 14 days, none sent back". On a row set to Review it says what its
 * reviewer did first: "Last 14 days: reviewer cleared 5, passed 2 to you".
 */
export function costWords(
  cost: WatchpointCostDto | undefined,
  loudness?: WatchpointLoudness,
): string {
  if (
    loudness === WatchpointLoudness.Review &&
    cost !== undefined &&
    cost.cleared + cost.passed > 0
  )
    return `Last 14 days: reviewer cleared ${String(cost.cleared)}, passed ${String(cost.passed)} to you`;
  if (cost === undefined || cost.cards === 0) return 'No cards in 14 days';
  const cards = `${String(cost.cards)} card${cost.cards === 1 ? '' : 's'}`;
  return cost.sentBack === 0
    ? `${cards} in 14 days, none sent back`
    : `${cards} in 14 days, ${String(cost.sentBack)} sent back`;
}

/** Under a row's control: what the builder gets, what it cost in 14 days, and the opt-in to card only on risky changes. */
export function LadderNote({
  label,
  loudness,
  cost,
  onlyRisky,
  onOnlyRiskyChange,
  disabled = false,
}: {
  readonly label: string;
  readonly loudness: WatchpointLoudness;
  readonly cost: WatchpointCostDto | undefined;
  /** Null when this row's option is not set on this page. */
  readonly onlyRisky: boolean | null;
  readonly onOnlyRiskyChange?: (next: boolean) => void;
  readonly disabled?: boolean;
}) {
  const carded = loudness !== WatchpointLoudness.Show;
  return (
    <Stack gap={4} mt={8}>
      <Text size="xs" data-testid="ladder-where" style={{ whiteSpace: 'normal' }}>
        {rungOf(loudness)?.gets}
      </Text>
      <Text size="xs" c="dimmed" data-testid="ladder-cost" style={{ whiteSpace: 'normal' }}>
        {costWords(cost, loudness)}
      </Text>
      {carded && onlyRisky !== null && onOnlyRiskyChange !== undefined ? (
        <Switch
          size="xs"
          mt={4}
          label="Card only on risky changes"
          description="Changes that only add go to Activity"
          aria-label={`Card only on risky changes for ${label}`}
          disabled={disabled}
          checked={onlyRisky}
          styles={{ label: { whiteSpace: 'normal' }, description: { whiteSpace: 'normal' } }}
          onChange={(e) => {
            onOnlyRiskyChange(e.currentTarget.checked);
          }}
        />
      ) : null}
    </Stack>
  );
}
