import { WatchpointLoudness } from '@10db/contracts';
import { Box, Text, Tooltip } from '@mantine/core';
import type { KeyboardEvent, MouseEvent } from 'react';
import { LADDER, OFF_RUNG } from './watchpoint-ladder';
import classes from './watchpoint-fader.module.css';

/** The fader's stops, quietest first: Off, then the ladder's four rungs. */
export const FaderLevel = { Off: 'off', ...WatchpointLoudness } as const;
export type FaderLevel = (typeof FaderLevel)[keyof typeof FaderLevel];

/** How wide the fader is in a row: five stops, with room to hover each. */
export const FADER_WIDTH = 170;

interface Stop {
  readonly level: FaderLevel;
  readonly label: string;
  /** What a change at this level gets the builder; Off's is said by the page, which knows its scope. */
  readonly gets: string | null;
  readonly tone: string;
}

/** Each stop has its own colour: Show grey, Review cyan, Ask blue, Hold orange; Off is the rail's own grey. */
const TONES: Record<FaderLevel, string> = {
  off: 'var(--mantine-color-dimmed)',
  show: 'var(--mantine-color-gray-5)',
  review: 'var(--mantine-color-cyan-filled)',
  ask: 'var(--mantine-color-blue-filled)',
  hold: 'var(--mantine-color-orange-filled)',
};

const STOPS: readonly Stop[] = [
  { level: FaderLevel.Off, label: OFF_RUNG.label, gets: null, tone: TONES.off },
  ...LADDER.map((rung) => ({
    level: rung.value,
    label: rung.label,
    gets: rung.gets,
    tone: TONES[rung.value],
  })),
];

/** The stops quietest first, loudest last; a band's order and a header's names read this one list. */
export const FADER_LEVELS: readonly FaderLevel[] = STOPS.map((s) => s.level);

export function levelLabel(level: FaderLevel): string {
  return STOPS.find((s) => s.level === level)?.label ?? '';
}

export function levelTone(level: FaderLevel): string {
  return TONES[level];
}

/** The stop names, once, over the faders of the rows below. */
export function FaderNames() {
  return (
    <Box className={classes['names']} aria-hidden>
      {STOPS.map((stop, i) => (
        <Box component="span" key={stop.level} className={classes['name']} style={{ '--i': i }}>
          {stop.label}
        </Box>
      ))}
    </Box>
  );
}

/**
 * When It Matches as five stops on a rail. A click on a stop sets that level; the stop's tooltip names it and says what
 * it gets. A half-filled knob means the card comes only on risky changes. A stop the page can't set is dimmed and its
 * tooltip says why.
 */
export function Fader({
  level,
  onPick,
  ariaLabel,
  offGets,
  unavailable = {},
  risky = false,
  disabled = false,
  ground,
  width = FADER_WIDTH,
}: {
  readonly level: FaderLevel;
  readonly onPick: (level: FaderLevel) => void;
  readonly ariaLabel: string;
  /** What Off means on this page, for its tooltip. */
  readonly offGets: string;
  /** Stops this row can't set, each with why. */
  readonly unavailable?: Partial<Record<FaderLevel, string>>;
  readonly risky?: boolean;
  /** While a save is on its way: a second change would be built from the list before it. */
  readonly disabled?: boolean;
  /** The colour the rail sits on, so the knob's ring blends in; the page's body when not given. */
  readonly ground?: string;
  /** The rail's width in px. */
  readonly width?: number;
}) {
  const at = FADER_LEVELS.indexOf(level);
  const tone = TONES[level];
  const blocked = (stop: FaderLevel): boolean => disabled || unavailable[stop] !== undefined;
  // One tab stop, on the current level; the arrow keys move to the next stop that can be set and pick it.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    event.stopPropagation();
    for (let i = at + step; i >= 0 && i < FADER_LEVELS.length; i += step) {
      const next = FADER_LEVELS[i];
      if (next === undefined || blocked(next)) continue;
      event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[i]?.focus();
      onPick(next);
      return;
    }
  };
  return (
    <Box
      role="radiogroup"
      aria-label={ariaLabel}
      className={classes['fader']}
      onKeyDown={onKeyDown}
      style={{
        '--i': at,
        '--reach': Math.max(0, at - 1),
        '--tone': tone,
        ...(ground === undefined ? {} : { '--fader-ground': ground }),
        maxWidth: width,
      }}
    >
      <span className={classes['track']} />
      {at > 1 ? (
        <span
          className={classes['fill']}
          style={{ left: 'calc(var(--pad) + (100% - 2 * var(--pad)) / 4)' }}
        />
      ) : null}
      {STOPS.map((stop, i) => {
        const why = unavailable[stop.level];
        return (
          <Tooltip
            key={stop.level}
            openDelay={150}
            multiline
            w={220}
            withinPortal
            label={
              <>
                <Text size="xs" fw={600} component="span" display="block">
                  {stop.label}
                </Text>
                <Text size="xs" component="span" display="block">
                  {why ?? stop.gets ?? offGets}
                </Text>
              </>
            }
          >
            <Box
              component="button"
              type="button"
              role="radio"
              aria-checked={stop.level === level}
              aria-label={stop.label}
              // A stop that can't be set stays focusable and keeps its tooltip; a press does nothing.
              {...(blocked(stop.level) ? { 'aria-disabled': true } : {})}
              tabIndex={stop.level === level ? 0 : -1}
              className={classes['stop']}
              {...(i > 0 && i < at ? { 'data-passed': '' } : {})}
              style={{ '--i': i, '--stop-tone': stop.tone, '--tone': tone }}
              onClick={(e: MouseEvent) => {
                e.stopPropagation();
                if (stop.level !== level && !blocked(stop.level)) onPick(stop.level);
              }}
            />
          </Tooltip>
        );
      })}
      <span
        className={classes['knob']}
        {...(level === FaderLevel.Off ? { 'data-off': '' } : {})}
        {...(risky && level !== FaderLevel.Off ? { 'data-risky': '' } : {})}
      />
    </Box>
  );
}
