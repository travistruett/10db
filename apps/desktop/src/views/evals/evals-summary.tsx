import type { EvalSuiteDto } from '@10db/contracts';
import { Box, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import type { ReactNode } from 'react';
import { FailureKind, failureKind } from './eval-figures';
import classes from './evals-summary.module.css';
import { EvalFilter, suiteFilter } from './evals-table';

/** What the summary counts: the suites, then what has no eval. */
export interface EvalsStanding {
  readonly suites: readonly EvalSuiteDto[];
  /** LLM work with no eval; null until an assessment has looked. */
  readonly gaps: number | null;
  /** Eval files no suite runs. */
  readonly files: number;
}

const count = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** The page in one sentence: what is failing, or that nothing is. */
function headline({ suites, gaps, files }: EvalsStanding): string {
  const failing = suites.filter((s) => suiteFilter(s) === EvalFilter.Failing).length;
  if (failing > 0) return count(failing, 'eval is failing', 'evals are failing');
  if (suites.some((s) => suiteFilter(s) === EvalFilter.Passing))
    return 'Every eval that has run is passing';
  if (suites.length > 0) return 'No eval has run yet';
  if (gaps !== null && gaps > 0)
    return count(gaps, 'model call has no eval', 'model calls have no eval');
  return count(files, 'eval file, and no suite runs it', 'eval files, and no suite runs them');
}

/** How the failing suites got there, so a new break stands out from one that has never passed. */
function failuresText(suites: readonly EvalSuiteDto[]): string | null {
  const kinds = suites.map(failureKind);
  const of = (kind: FailureKind): number => kinds.filter((k) => k === kind).length;
  const broke = of(FailureKind.JustBroke);
  const never = of(FailureKind.NeverPasses);
  const onAndOff = of(FailureKind.OnAndOff);
  const parts = [
    ...(broke > 0 ? [`${String(broke)} broke on ${broke === 1 ? 'its' : 'their'} last run`] : []),
    ...(never > 0
      ? [`${String(never)} ${never === 1 ? 'has' : 'have'} failed every recent run`]
      : []),
    ...(onAndOff > 0
      ? [`${String(onAndOff)} ${onAndOff === 1 ? 'comes and goes' : 'come and go'}`]
      : []),
  ];
  return parts.length === 0 ? null : parts.join(', ');
}

const filled = (color: string): string => `var(--mantine-color-${color}-filled)`;

/** One count under the bar, in its part's color, that narrows the table to it; pressed again it clears itself. */
function FilterButton({
  filter,
  color,
  n,
  label,
  active,
  onFilter,
}: {
  readonly filter: EvalFilter;
  /** Null for a count that is no part of the bar. */
  readonly color: string | null;
  /** Null until an assessment has looked. */
  readonly n: number | null;
  readonly label: string;
  readonly active: EvalFilter | null;
  readonly onFilter: (filter: EvalFilter | null) => void;
}) {
  return (
    <UnstyledButton
      className={classes['filter']}
      aria-pressed={active === filter}
      onClick={() => {
        onFilter(active === filter ? null : filter);
      }}
    >
      {color === null ? null : (
        <Box
          component="span"
          aria-hidden
          w={8}
          h={8}
          style={{ borderRadius: '50%', flex: 'none', background: filled(color) }}
        />
      )}
      <span>
        <Text span inherit fw={600} c={n === 0 || n === null ? 'dimmed' : 'bright'}>
          {n ?? '—'}
        </Text>{' '}
        {label}
      </span>
    </UnstyledButton>
  );
}

/**
 * How the project's evals stand: a sentence, one bar split by state, and under it each state's count, which narrows
 * the table to it (the active one clears itself). `aside` is what the page says of the last assessment.
 */
export function EvalsSummary({
  standing,
  filter,
  onFilter,
  aside,
}: {
  readonly standing: EvalsStanding;
  readonly filter: EvalFilter | null;
  readonly onFilter: (filter: EvalFilter | null) => void;
  readonly aside: ReactNode;
}) {
  const { suites, gaps, files } = standing;
  const suitesIn = (group: EvalFilter): number =>
    suites.filter((s) => suiteFilter(s) === group).length;
  const parts = [
    { filter: EvalFilter.Failing, color: 'red', n: suitesIn(EvalFilter.Failing), label: 'failing' },
    {
      filter: EvalFilter.Passing,
      color: 'green',
      n: suitesIn(EvalFilter.Passing),
      label: 'passing',
    },
    {
      filter: EvalFilter.NotRun,
      color: 'gray',
      n: suitesIn(EvalFilter.NotRun),
      label: 'not run yet',
    },
    { filter: EvalFilter.NoEval, color: 'yellow', n: gaps, label: 'no eval' },
  ] as const;
  const failures = failuresText(suites);
  return (
    <Stack component="section" aria-label="Evals at a glance" gap={12}>
      <Group justify="space-between" align="baseline" wrap="nowrap" gap="md">
        <Text size="sm" c="dimmed">
          <Text span fz={17} fw={600} c="var(--mantine-color-bright)" mr={10}>
            {headline(standing)}
          </Text>
          {failures}
        </Text>
        {aside}
      </Group>
      <div className={classes['bar']} aria-hidden>
        {parts.map((part) =>
          part.n === null || part.n === 0 ? null : (
            <Box
              key={part.filter}
              className={classes['part']}
              data-faded={filter !== null && filter !== part.filter ? '' : undefined}
              style={{ flex: `${String(part.n)} 1 0`, background: filled(part.color) }}
            />
          ),
        )}
      </div>
      <Group gap={4} className={classes['filters']}>
        {parts.map((part) => (
          <FilterButton key={part.filter} {...part} active={filter} onFilter={onFilter} />
        ))}
        {/* A file no suite runs is neither an eval nor work without one, so it is no part of the bar. */}
        {files === 0 ? null : (
          <FilterButton
            filter={EvalFilter.Unlinked}
            color={null}
            n={files}
            label={files === 1 ? 'unlinked file' : 'unlinked files'}
            active={filter}
            onFilter={onFilter}
          />
        )}
      </Group>
    </Stack>
  );
}
