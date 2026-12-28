import { Box, Group, Text, Tooltip } from '@mantine/core';
import type { EvalModelResultDto, EvalTrendPointDto } from '@10db/contracts';
import { missedText, unansweredText } from './eval-figures';
import classes from './result-marks.module.css';

/** A run's result as a dot: filled green for passed, a red ring for failed. The words beside carry it. */
export function ResultDot({ passed }: { readonly passed: boolean }) {
  return (
    <Box
      component="span"
      aria-hidden
      w={8}
      h={8}
      style={{
        display: 'inline-block',
        flex: 'none',
        borderRadius: '50%',
        ...(passed
          ? { background: 'var(--mantine-color-green-filled)' }
          : { boxShadow: 'inset 0 0 0 1.5px var(--mantine-color-red-filled)' }),
      }}
    />
  );
}

/** How faint the oldest run of a full trend is; the newest is whole. */
const OLDEST_OPACITY = 0.3;
/** The most ticks a trend holds before the newest (`EvalSuiteDto.trend`). */
const OLDER_RUNS = 7;

/**
 * The last runs, oldest first, as ticks: tall and green for passed, short and red for failed, fading with age so
 * the newest leads. A gap stands where the eval itself changed, so a tick is read against runs of the same eval.
 */
export function Trend({ runs }: { readonly runs: readonly EvalTrendPointDto[] }) {
  if (runs.length === 0) return null;
  const failed = runs.filter((run) => !run.passed).length;
  const changes = runs.filter((run) => run.evalChanged).length;
  const span = runs.length === 1 ? 'The only run' : `Last ${String(runs.length)} runs`;
  const words = `${span}: ${failed === 0 ? 'none' : String(failed)} failed${
    changes > 0
      ? `, the eval changed ${changes === 1 ? 'once' : `${String(changes)} times`} (the gap)`
      : ''
  }`;
  return (
    <Tooltip label={words}>
      <div className={classes['trend']} role="img" aria-label={words}>
        {runs.map((run, place) => (
          <span
            key={`${String(place)}-${String(run.passed)}`}
            className={classes['tick']}
            data-failed={run.passed ? undefined : ''}
            data-changed={run.evalChanged && place > 0 ? '' : undefined}
            style={{
              opacity: 1 - (1 - OLDEST_OPACITY) * ((runs.length - 1 - place) / OLDER_RUNS),
            }}
          />
        ))}
      </div>
    </Tooltip>
  );
}

/** The project's name for a binding, when it says more than the model it names (`SMART@medium`). */
function slotText(result: EvalModelResultDto): string | null {
  if (result.slot === null || result.slot.startsWith(result.model)) return null;
  return result.slot;
}

const passedText = (result: EvalModelResultDto): string => {
  const total = result.gates.length;
  if (total === 0) return 'Passed';
  return total === 1 ? '1 gate' : `All ${String(total)} gates`;
};

/**
 * One model's line in a run: its result, the model, and under it in one dim line what it missed. Red is the dot's
 * alone, so a row with several failures still reads. The line never wraps: the cost and time beside it line up.
 */
export function ModelLine({ result }: { readonly result: EvalModelResultDto }) {
  const detail = [
    result.passed ? passedText(result) : missedText(result),
    unansweredText(result.unanswered),
    slotText(result),
  ]
    .filter((part) => part !== null)
    .join(' · ');
  return (
    <div className={classes['line']}>
      <Group gap={8} wrap="nowrap">
        <ResultDot passed={result.passed} />
        <Text size="sm" c="var(--mantine-color-bright)" truncate="end" title={result.model}>
          {result.model}
        </Text>
      </Group>
      <Text size="xs" c="dimmed" pl={16} truncate="end" title={detail}>
        {detail}
      </Text>
    </div>
  );
}

/** A figure of one model (its cost, its time), on the line that names the model. */
export function ModelFigure({
  children,
  dimmed = false,
}: {
  readonly children: string;
  readonly dimmed?: boolean;
}) {
  return (
    <div className={classes['line']}>
      <Text
        size="sm"
        ta="right"
        {...(dimmed ? { c: 'dimmed' } : {})}
        style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
      >
        {children}
      </Text>
    </div>
  );
}
