import { Box } from '@mantine/core';
import { useEffect, useState } from 'react';

/** How many marks are kept: more than the widest line shows. */
const MARKS = 64;
/** A level under this is the room's own noise, drawn as a dot. */
const QUIET = 0.15;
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
  readonly level: number;
}

const SILENCE: readonly Mark[] = Array.from({ length: MARKS }, (_, id) => ({ id, level: 0 }));

/** One mark for each level heard, the newest at the right. */
export function LevelLine({ onLevel, flat }: LevelLineProps) {
  const [marks, setMarks] = useState(SILENCE);
  useEffect(
    () =>
      onLevel((level) => {
        setMarks((now) => [...now.slice(1), { id: (now.at(-1)?.id ?? 0) + 1, level }]);
      }),
    [onLevel],
  );
  return (
    <Box
      data-level-line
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
            flat || mark.level < QUIET
              ? DOT
              : Math.round(DOT * 2 + Math.min(1, mark.level) * (TALLEST - DOT * 2))
          }
          bg="var(--mantine-color-dimmed)"
          style={{ flex: 'none', borderRadius: DOT }}
        />
      ))}
    </Box>
  );
}
