import { WatchpointLoudness } from '@10db/contracts';
import {
  Box,
  SegmentedControl,
  Tooltip,
  type MantineSize,
  type MantineSpacing,
} from '@mantine/core';
import { LADDER, LADDER_WORDS } from './watchpoint-ladder';
import { ProjectChoice } from './watchpoint-lists';

/** What each rung does, in the words the pages' info button uses. */
export const LOUDNESS_WORDS = LADDER_WORDS;

/** Says what Show, Ask and Hold do when the pointer rests on a When It Matches control. */
function WithLoudnessWords({ children }: { readonly children: React.ReactNode }) {
  return (
    <Tooltip label={LOUDNESS_WORDS} multiline w={280} openDelay={400} withinPortal>
      <Box display="inline-block">{children}</Box>
    </Tooltip>
  );
}

function isLoudness(value: string): value is WatchpointLoudness {
  return Object.values<string>(WatchpointLoudness).includes(value);
}

/** When It Matches for a watchpoint in its own list: Show, Ask or Hold. */
export function LoudnessControl({
  value,
  onChange,
  ariaLabel,
  mt,
  size = 'xs',
  disabled = false,
}: {
  readonly value: WatchpointLoudness;
  readonly onChange: (value: WatchpointLoudness) => void;
  readonly ariaLabel: string;
  readonly mt?: MantineSpacing;
  readonly size?: MantineSize;
  /** While a save is on its way: a second change would be built from the list before it. */
  readonly disabled?: boolean;
}) {
  return (
    <WithLoudnessWords>
      <SegmentedControl
        size={size}
        disabled={disabled}
        {...(mt === undefined ? {} : { mt })}
        aria-label={ariaLabel}
        data={LADDER.map((rung) => ({ value: rung.value, label: rung.label }))}
        value={value}
        onChange={(next) => {
          if (isLoudness(next)) onChange(next);
        }}
      />
    </WithLoudnessWords>
  );
}

function isProjectChoice(value: string): value is ProjectChoice {
  return Object.values<string>(ProjectChoice).includes(value);
}

/**
 * When It Matches for one of the builder's watchpoints in a project: Show, Ask, Hold or Off, with the one that
 * applies here selected. A row that follows All Projects shows All Projects' choice, so there is no separate
 * Default; picking All Projects' choice again goes back to following it (the holder decides, `pickedChoice`).
 */
export function ProjectChoiceControl({
  value,
  defaultLoudness,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  readonly value: ProjectChoice | WatchpointLoudness;
  readonly defaultLoudness: WatchpointLoudness;
  readonly onChange: (value: ProjectChoice) => void;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
}) {
  return (
    <WithLoudnessWords>
      <SegmentedControl
        size="xs"
        disabled={disabled}
        aria-label={ariaLabel}
        data={[
          ...LADDER.map((rung) => ({ value: rung.value, label: rung.label })),
          { value: ProjectChoice.Off, label: 'Off' },
        ]}
        value={value === ProjectChoice.Default ? defaultLoudness : value}
        onChange={(next) => {
          if (isProjectChoice(next)) onChange(next);
        }}
      />
    </WithLoudnessWords>
  );
}
