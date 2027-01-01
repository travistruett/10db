import { Box } from '@mantine/core';
import { useEffect, useState } from 'react';

/** How many marks are kept: more than the widest line shows. */
const MARKS = 64;
/** A height under this is drawn as a dot. */
const QUIET = 0.12;
const DOT = 2;
const TALLEST = 18;

export interface LevelLineProps {
  /** Passes each level on, 0 to 1, until the returned call. */
  readonly onLevel: (listener: (level: number) => void) => () => void;
  /** All dots: nothing more is heard. */
  readonly flat: boolean;
}

interface Mark {
  readonly id: number;
  /** 0 to 1. */
  readonly height: number;
}

const SILENCE: readonly Mark[] = Array.from({ length: MARKS }, (_, id) => ({ id, height: 0 }));

/** Where the room's noise is taken to be until it is heard. */
const ROOM = 0.17;
/** How much louder than the room a sound is before it counts. */
const OVER_ROOM = 0.08;
/** The least there is between the room and the tallest bar, so faint sounds stay small. */
const LEAST_RANGE = 0.33;
/** Over 1, it draws the middling sounds shorter, so the bars of a steady voice still differ. */
const CONTRAST = 1.3;
/** What the room's noise rises by, and the loudest sound falls by, with each level. */
const ROOM_RISES = 0.005;
const LOUDEST_FALLS = 0.001;

/**
 * Turns levels into heights by what this microphone has heard lately, from the room's own noise to the
 * loudest sound: microphones differ by far more than a voice does.
 */
export function createHeights(): (level: number) => number {
  let room = ROOM;
  let loudest = 0;
  return (level) => {
    // No sound at all is a microphone still starting, which says nothing of the room.
    if (level === 0) return 0;
    room = Math.min(level, room + ROOM_RISES);
    loudest = Math.max(level, loudest - LOUDEST_FALLS, room + LEAST_RANGE);
    const quietest = room + OVER_ROOM;
    return Math.max(0, (level - quietest) / (loudest - quietest)) ** CONTRAST;
  };
}

/** One mark for each level heard, the newest at the right. */
export function LevelLine({ onLevel, flat }: LevelLineProps) {
  const [marks, setMarks] = useState(SILENCE);
  useEffect(() => {
    const heightOf = createHeights();
    return onLevel((level) => {
      const height = heightOf(level);
      setMarks((now) => [...now.slice(1), { id: (now.at(-1)?.id ?? 0) + 1, height }]);
    });
  }, [onLevel]);
  return (
    <Box
      aria-hidden="true"
      style={{
        display: 'flex',
        justifyContent: 'flex-end',
        alignItems: 'center',
        gap: 4,
        height: TALLEST,
        overflow: 'hidden',
      }}
    >
      {marks.map((mark) => (
        <Box
          key={mark.id}
          w={DOT}
          h={
            flat || mark.height < QUIET
              ? DOT
              : Math.round(DOT * 2 + mark.height * (TALLEST - DOT * 2))
          }
          bg="var(--mantine-color-dimmed)"
          style={{ flex: 'none', borderRadius: DOT }}
        />
      ))}
    </Box>
  );
}
