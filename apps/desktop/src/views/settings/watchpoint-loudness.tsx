import { WatchpointLoudness } from '@10db/contracts';
import {
  Box,
  Group,
  Select,
  Stack,
  Text,
  type MantineSize,
  type MantineSpacing,
  type SelectProps,
} from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { useState } from 'react';
import { LADDER, LadderMeter, OFF_RUNG } from './watchpoint-ladder';
import { ProjectChoice } from './watchpoint-lists';

/** One option of the ladder's select: its name, what the builder gets and how far up the ladder it is. */
interface LadderOption {
  readonly value: string;
  readonly label: string;
  readonly gets: string;
  readonly level: number;
}

const LADDER_OPTIONS: readonly LadderOption[] = LADDER;

/**
 * The ladder as a select. Closed, it names the mode with its mark; open, it lists every mode quietest first, each
 * with one line of what the builder gets, so the modes can be compared before one is picked. A segmented control
 * showed only one-word names, so learning what each did meant hovering or clicking, and every click saved.
 */
function LadderSelect({
  options,
  value,
  onPick,
  ariaLabel,
  mt,
  size,
  disabled,
}: {
  readonly options: readonly LadderOption[];
  readonly value: string;
  readonly onPick: (value: string) => void;
  readonly ariaLabel: string;
  readonly mt?: MantineSpacing | undefined;
  readonly size: MantineSize;
  readonly disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const byValue = new Map(options.map((o) => [o.value, o]));
  const level = byValue.get(value)?.level;
  const renderOption: SelectProps['renderOption'] = ({ option, checked }) => {
    const rung = byValue.get(option.value);
    if (rung === undefined) return option.label;
    return (
      <Group gap={10} wrap="nowrap" align="flex-start" flex={1}>
        <Box mt={4}>
          <LadderMeter level={rung.level} />
        </Box>
        <Stack gap={0} style={{ minWidth: 0, flex: 1 }}>
          <Text size="sm" fw={600}>
            {rung.label}
          </Text>
          <Text size="xs" c="dimmed">
            {rung.gets}
          </Text>
        </Stack>
        {checked ? (
          <IconCheck size={14} stroke={2} aria-hidden style={{ flex: 'none', marginTop: 4 }} />
        ) : null}
      </Group>
    );
  };
  return (
    <Select
      size={size}
      w={size === 'xs' ? 136 : 200}
      {...(mt === undefined ? {} : { mt })}
      disabled={disabled}
      aria-label={ariaLabel}
      allowDeselect={false}
      withCheckIcon={false}
      leftSection={level === undefined ? null : <LadderMeter level={level} />}
      data={options.map((o) => ({ value: o.value, label: o.label }))}
      value={value}
      renderOption={renderOption}
      maxDropdownHeight={400}
      comboboxProps={{ width: 340, position: 'bottom-start' }}
      styles={{ input: { cursor: 'pointer' } }}
      onChange={(next) => {
        if (next !== null) onPick(next);
      }}
      onDropdownOpen={() => {
        setOpen(true);
      }}
      onDropdownClose={() => {
        setOpen(false);
      }}
      // Esc on the open list closes only the list: marked handled, the drawer or page around it leaves it alone.
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') event.preventDefault();
      }}
    />
  );
}

function isLoudness(value: string): value is WatchpointLoudness {
  return Object.values<string>(WatchpointLoudness).includes(value);
}

/** When It Matches for a watchpoint in its own list: Show, Review, Ask or Hold. */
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
    <LadderSelect
      options={LADDER_OPTIONS}
      value={value}
      ariaLabel={ariaLabel}
      mt={mt}
      size={size}
      disabled={disabled}
      onPick={(next) => {
        if (isLoudness(next)) onChange(next);
      }}
    />
  );
}

function isProjectChoice(value: string): value is ProjectChoice {
  return Object.values<string>(ProjectChoice).includes(value);
}

/**
 * When It Matches for one of the builder's watchpoints in a project: Show, Review, Ask, Hold or Off, with the one that
 * applies here selected. A row that follows All Projects shows All Projects' choice, so there is no separate
 * Default; picking All Projects' choice again goes back to following it (the holder decides, `pickedChoice`).
 */
export function ProjectChoiceControl({
  value,
  defaultLoudness,
  project,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  readonly value: ProjectChoice | WatchpointLoudness;
  readonly defaultLoudness: WatchpointLoudness;
  /** The project's name, for Off's line. */
  readonly project: string;
  readonly onChange: (value: ProjectChoice) => void;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
}) {
  return (
    <LadderSelect
      options={[
        ...LADDER_OPTIONS,
        {
          value: ProjectChoice.Off,
          label: OFF_RUNG.label,
          gets: OFF_RUNG.gets(project),
          level: OFF_RUNG.level,
        },
      ]}
      value={value === ProjectChoice.Default ? defaultLoudness : value}
      ariaLabel={ariaLabel}
      size="xs"
      disabled={disabled}
      onPick={(next) => {
        if (isProjectChoice(next)) onChange(next);
      }}
    />
  );
}
