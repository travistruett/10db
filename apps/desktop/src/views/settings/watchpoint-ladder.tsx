import { WatchpointLoudness, type WatchpointCostDto } from '@10db/contracts';
import { Stack, Switch, Text } from '@mantine/core';

/** One rung of the loudness ladder: the control's short label and where a hit on it goes, in words. */
export interface LadderRung {
  readonly value: WatchpointLoudness;
  readonly label: string;
  readonly where: string;
  /** Who answers its card, when that is not the builder alone. */
  readonly answeredBy?: string;
}

/**
 * The loudness ladder, quietest first. The controls, their labels and each row's sentence are all drawn from this one
 * list, so a rung added between two others is one entry here.
 */
export const LADDER: readonly LadderRung[] = [
  {
    value: WatchpointLoudness.Show,
    label: 'Show',
    where: 'In Activity: a notice, no card',
  },
  {
    value: WatchpointLoudness.Review,
    label: 'Review',
    where: 'Ask a reviewer: a fresh reviewer checks it; you get a card only if it doubts',
  },
  {
    value: WatchpointLoudness.Ask,
    label: 'Ask',
    where: 'Ask me: its own card in the Inbox',
  },
  {
    value: WatchpointLoudness.Hold,
    label: 'Hold',
    where: 'Hold the merge: a blocking card',
  },
];

/** What a rung does, for the hover on a control. */
export const LADDER_WORDS = LADDER.map((rung) => `${rung.label}: ${rung.where}.`).join(' ');

/**
 * The last 14 days' cards, in a phrase: "81 cards, none sent back". On a row set to Review it says what its reviewer did
 * first: "reviewer cleared 5, passed 2 to you".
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
    return `Reviewer cleared ${String(cost.cleared)}, passed ${String(cost.passed)} to you`;
  if (cost === undefined || cost.cards === 0) return 'No cards in 14 days';
  const cards = `${String(cost.cards)} card${cost.cards === 1 ? '' : 's'}`;
  return cost.sentBack === 0
    ? `${cards}, none sent back`
    : `${cards}, ${String(cost.sentBack)} sent back`;
}

/** Under a row's control: where its hits go, what it cost in 14 days, and the opt-in to card only on risky changes. */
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
  const rung = LADDER.find((r) => r.value === loudness);
  const loud = loudness !== WatchpointLoudness.Show;
  return (
    <Stack gap={4} mt={6}>
      <Text size="xs" data-testid="ladder-where" style={{ whiteSpace: 'normal' }}>
        {rung?.where}
        {rung?.answeredBy === undefined ? '' : ` (${rung.answeredBy})`}
      </Text>
      <Text size="xs" c="dimmed" data-testid="ladder-cost">
        {costWords(cost, loudness)}
      </Text>
      {loud && onlyRisky !== null && onOnlyRiskyChange !== undefined ? (
        <Switch
          size="xs"
          label="Card only on risky changes"
          description="Additive changes go to Activity instead"
          aria-label={`Card only on risky changes for ${label}`}
          disabled={disabled}
          checked={onlyRisky}
          onChange={(e) => {
            onOnlyRiskyChange(e.currentTarget.checked);
          }}
        />
      ) : null}
    </Stack>
  );
}
