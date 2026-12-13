import { JudgeDecision, ReplayDecision } from '@10db/contracts';
import { ScatterChart } from '@mantine/charts';
import { Group, Paper, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { z } from 'zod';
import { useJudgeReplays } from '../../daemon/judge-queries';
import { RaisedPanel } from '../../shell/raised-panel';
import { DECISIONS } from './decision-catalogue';
import { costAxis } from './decision-model-series';
import { formatDecisionUsd, modelName } from './decision-numbers';
import { PICK_COLOR } from './pick-color';
import { ReplayAxis, replaySeries, type ReplayPoint } from './replay-series';
import { costTickLabel, costTicks } from './rightsizing-series';
import { SectionHeading } from './section-heading';

const TooltipPoint = z.object({ id: z.number() });

const DECISION_VALUES = Object.values(ReplayDecision);

const secondsLabel = (value: number): string =>
  value < 1 ? `${String(Math.round(value * 1000))} ms` : `${String(value)} s`;

const percent = (value: number): string => `${String(Math.round(value))}%`;

function AgreementScatter({
  series,
  axis,
  current,
}: {
  readonly series: ReturnType<typeof replaySeries>;
  readonly axis: ReplayAxis;
  readonly current: string;
}) {
  const { points, freeX, frontier } = series;
  const xs = points.map((p) => p.x);
  const cost = axis === ReplayAxis.Cost ? costAxis(xs, freeX) : null;
  const ticks = axis === ReplayAxis.Time ? costTicks(Math.min(...xs), Math.max(...xs)) : [];
  const first = ticks[0];
  const last = ticks.at(-1);
  const domain =
    cost !== null
      ? { domain: [...cost.domain], ticks: [...cost.ticks], interval: 0 }
      : first === undefined || last === undefined || first === last
        ? { domain: ['auto', 'auto'] }
        : { domain: [first, last], ticks, interval: 0 };
  return (
    <ScatterChart
      // Recharts keeps its series from before, so a changed set of points needs a fresh chart.
      key={`${axis}|${points.map((p) => p.id).join('|')}`}
      h={300}
      data={[
        {
          name: 'Replayed models',
          color: 'gray.6',
          data: points.map((p, id) => ({ id, x: p.x, agreement: p.agreement })),
        },
      ]}
      dataKey={{ x: 'x', y: 'agreement' }}
      xAxisLabel={
        axis === ReplayAxis.Cost
          ? 'Cost per million decisions (USD, log scale)'
          : 'Seconds per decision (log scale)'
      }
      yAxisLabel="Agreed with what happened (%)"
      xAxisProps={{
        scale: 'log',
        type: 'number',
        ...domain,
        tickFormatter: (value: number) => {
          if (axis === ReplayAxis.Time) return secondsLabel(value);
          return value === freeX ? 'Free' : costTickLabel(value);
        },
      }}
      yAxisProps={{ type: 'number', domain: [0, 100], ticks: [0, 25, 50, 75, 100], interval: 0 }}
      strokeDasharray="0"
      gridColor="var(--mantine-color-default-border)"
      referenceLines={frontier.flatMap((to, i) => {
        const from = frontier[i - 1];
        if (from === undefined) return [];
        return [
          {
            segment: [
              { x: from.x, y: from.agreement },
              { x: to.x, y: to.agreement },
            ] as const,
            color: 'blue.6',
            strokeWidth: 1.5,
          },
        ];
      })}
      referenceDots={points
        .filter((p) => p.id === current)
        .map((p) => ({
          x: p.x,
          y: p.agreement,
          r: 9,
          fill: 'none',
          stroke: `var(--mantine-color-${PICK_COLOR}-6)`,
          strokeWidth: 2.5,
        }))}
      tooltipProps={{
        wrapperStyle: { zIndex: 10 },
        content: ({ payload }) => {
          const parsed = TooltipPoint.safeParse(payload[0]?.payload);
          const point: ReplayPoint | undefined = parsed.success
            ? points[parsed.data.id]
            : undefined;
          if (point === undefined) return null;
          return (
            <Paper
              px="sm"
              py="xs"
              withBorder
              shadow="float"
              style={{
                background: 'var(--mantine-color-default)',
                borderColor: 'var(--mantine-color-default-border)',
              }}
            >
              <Text size="sm" fw={500}>
                {point.name}
              </Text>
              <Text size="xs">
                {point.agreed} of {point.scored} agreed ({percent(point.agreement)})
              </Text>
              <Text size="xs">
                {axis === ReplayAxis.Time
                  ? `${secondsLabel(point.value)} a decision`
                  : point.value === 0
                    ? 'Free'
                    : `${formatDecisionUsd(point.value)} per million decisions`}
              </Text>
              {point.id === current ? <Text size="xs">Current model</Text> : null}
            </Paper>
          );
        },
      }}
    />
  );
}

/** Decision Models' agreement chart: one decision's replayed models, by what happened and what they cost or take. */
export function ReplayChart({
  currentOf,
}: {
  /** The model each decision uses now. */
  readonly currentOf: (decision: ReplayDecision) => string;
}) {
  const replays = useJudgeReplays();
  const [picked, setPicked] = useState<ReplayDecision | null>(null);
  const [axis, setAxis] = useState<ReplayAxis>(ReplayAxis.Cost);
  const all = replays.data?.results ?? [];
  // Until one is picked, the first decision with a score to draw.
  const decision =
    picked ??
    DECISION_VALUES.find((d) => all.some((r) => r.decision === d && r.scored > 0)) ??
    JudgeDecision.QuestionRoute;
  const results = all.filter((r) => r.decision === decision);
  const series = replaySeries(results, axis);
  const current = currentOf(decision);

  const body = () => {
    if (replays.isError)
      return (
        <Text size="sm" c="red" role="alert">
          {replays.error.message}
        </Text>
      );
    if (results.length === 0)
      return (
        <Text size="sm" c="dimmed">
          No replay of this decision yet. Open it under Settings › Decisions and use Try on My
          Decisions.
        </Text>
      );
    if (series.points.length === 0)
      return (
        <Text size="sm" c="dimmed">
          No score: none of the replayed answers could be held against what happened.
        </Text>
      );
    return (
      <Stack gap="xs">
        <RaisedPanel padded>
          <AgreementScatter series={series} axis={axis} current={current} />
        </RaisedPanel>
        <Text size="xs" c="dimmed">
          The blue line is the best agreement for its {axis === ReplayAxis.Cost ? 'cost' : 'time'}.
          {series.points.some((p) => p.id === current)
            ? ''
            : ` The current model, ${modelName(current, undefined)}, has no score here.`}
          {series.omitted > 0
            ? ` ${String(series.omitted)} ${series.omitted === 1 ? 'model' : 'models'} with no score or ${axis === ReplayAxis.Cost ? 'cost' : 'time'} ${series.omitted === 1 ? 'is' : 'are'} not drawn.`
            : ''}
        </Text>
      </Stack>
    );
  };

  return (
    <Stack gap="sm">
      <SectionHeading
        title="Agreement and Cost"
        line="How often each model agreed with what happened, on your own decisions. A ring marks the current model."
      />
      <Group gap="sm">
        <Select
          size="xs"
          aria-label="Decision to chart"
          w={260}
          allowDeselect={false}
          value={decision}
          onChange={(value) => {
            setPicked(DECISION_VALUES.find((d) => d === value) ?? null);
          }}
          data={DECISION_VALUES.map((d) => ({ value: d, label: DECISIONS[d].label }))}
        />
        <SegmentedControl
          size="xs"
          aria-label="Plot agreement against"
          value={axis}
          onChange={(value) => {
            setAxis(value === ReplayAxis.Time ? ReplayAxis.Time : ReplayAxis.Cost);
          }}
          data={[
            { value: ReplayAxis.Cost, label: 'Cost' },
            { value: ReplayAxis.Time, label: 'Time' },
          ]}
        />
      </Group>
      {body()}
    </Stack>
  );
}
