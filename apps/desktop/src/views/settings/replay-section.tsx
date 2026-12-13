import {
  isReplayDecision,
  JudgeDecision,
  REPLAY_LIMITS,
  type AskedDecision,
  type JudgeReplayPreviewDto,
  type JudgeReplayResultDto,
  type ReplayDecision,
} from '@10db/contracts';
import {
  Button,
  Checkbox,
  Group,
  Progress,
  SegmentedControl,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useState } from 'react';
import { DaemonRequestError } from '../../daemon/client';
import { useJudgeReplays, useReplayPreview, useStartReplay } from '../../daemon/judge-queries';
import { formatDecisionUsd } from './decision-numbers';
import { byAgreement } from './replay-series';

/** What has to happen after a decision before an answer to it can be scored. */
const KNOWN_ONCE: Readonly<Record<ReplayDecision, string>> = {
  [JudgeDecision.ShapeRecord]:
    'An answer is known once you keep what the message led to, or the conversation is converted or sits idle for 7 days.',
  [JudgeDecision.ShapeElsewhere]:
    'An answer is known once you keep what the message led to, or the conversation is converted or sits idle for 7 days.',
  [JudgeDecision.QuestionRoute]:
    'A routing is known once you reroute the question, or you or a stakeholder answer it where 10db sent it.',
  [JudgeDecision.ThreadAnswer]:
    'A reading is known once you or a stakeholder answer the question it was read for.',
};

const PLAN_MESSAGES = 'the Plan messages, yours and Claude’s, that each of these decisions read';

/** What a replay puts in front of a maker: the text each decision's logged calls hold. */
const SENDS: Readonly<Record<ReplayDecision, string>> = {
  [JudgeDecision.ShapeRecord]: PLAN_MESSAGES,
  [JudgeDecision.ShapeElsewhere]: PLAN_MESSAGES,
  [JudgeDecision.QuestionRoute]:
    'these questions’ text and options, their task and goal titles, and your stakeholders’ names',
  [JudgeDecision.ThreadAnswer]:
    'these questions and up to 50 Slack messages about each, with the names of the people who wrote them,',
};

const messageOf = (error: unknown): string =>
  error instanceof DaemonRequestError ? error.message : "Couldn't reach the daemon.";

const counted = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

/** Each maker a replay can ask, with how many models it has and the most they could cost together. */
function makersOf(models: JudgeReplayPreviewDto['models']) {
  const makers = new Map<string, { models: number; maxUsd: number }>();
  for (const model of models) {
    const maker = makers.get(model.maker) ?? { models: 0, maxUsd: 0 };
    makers.set(model.maker, { models: maker.models + 1, maxUsd: maker.maxUsd + model.maxUsd });
  }
  return [...makers]
    .map(([name, maker]) => ({ name, ...maker }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function Score({ result }: { readonly result: JudgeReplayResultDto }) {
  if (result.scored > 0)
    return (
      <Text size="xs">
        {result.agreed} of {result.scored} agreed (
        {Math.round((result.agreed / result.scored) * 100)}%), {result.sent} sent
      </Text>
    );
  return (
    <Text size="xs" c="dimmed">
      {result.answered === 0
        ? `No score: it answered none of ${String(result.sent)}`
        : 'No score: none of its answers can be held against what happened'}
    </Text>
  );
}

function Results({
  results,
  current,
}: {
  readonly results: readonly JudgeReplayResultDto[];
  readonly current: string;
}) {
  return (
    <Table aria-label="Replay results" verticalSpacing={4} horizontalSpacing="xs">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Model</Table.Th>
          <Table.Th>Agreed With What Happened</Table.Th>
          <Table.Th ta="right">Per Million</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {byAgreement(results).map((result) => (
          <Table.Tr key={result.model}>
            <Table.Td>
              <Text size="xs">{result.name}</Text>
              {result.model === current ? (
                <Text size="xs" c="dimmed">
                  Current model
                </Text>
              ) : null}
            </Table.Td>
            <Table.Td>
              <Score result={result} />
            </Table.Td>
            <Table.Td ta="right">
              <Text size="xs">
                {result.costPerMillionUsd === null
                  ? '—'
                  : formatDecisionUsd(result.costPerMillionUsd)}
              </Text>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function Replay({
  decision,
  current,
}: {
  readonly decision: ReplayDecision;
  /** The model the decision uses now. */
  readonly current: string;
}) {
  const [limit, setLimit] = useState<(typeof REPLAY_LIMITS)[number]>(REPLAY_LIMITS[1]);
  const [ticked, setTicked] = useState<string[] | null>(null);
  const preview = useReplayPreview(decision, limit);
  const replays = useJudgeReplays();
  const start = useStartReplay();

  if (preview.isError)
    return (
      <Text size="xs" c="red" role="alert">
        {messageOf(preview.error)}
      </Text>
    );
  const data = preview.data;
  if (data === undefined)
    return (
      <Text size="xs" c="dimmed">
        Reading what a replay would send…
      </Text>
    );

  const makers = makersOf(data.models);
  const currentMaker = data.models.find((m) => m.id === current)?.maker;
  const chosen = ticked ?? (currentMaker === undefined ? [] : [currentMaker]);
  const picked = makers.filter((m) => chosen.includes(m.name));
  // Summed model by model, as the daemon counts them, so the cap is the figure shown.
  const maxUsd = data.models
    .filter((m) => chosen.includes(m.maker))
    .reduce((sum, m) => sum + m.maxUsd, 0);
  const running = replays.data?.running ?? null;
  const results = replays.data?.results.filter((r) => r.decision === decision) ?? [];

  const controls = () => {
    if (data.unavailable !== null) return <Text size="xs">{data.unavailable}</Text>;
    if (data.known === 0)
      return (
        <Text size="xs">
          {data.logged === 0
            ? `No score yet: there is no logged call to replay. A call keeps what it sent for ${String(data.keptDays)} days.`
            : `No score yet: none of the ${counted(data.logged, 'logged call')} has a known outcome. ${KNOWN_ONCE[decision]}`}
        </Text>
      );
    return (
      <>
        <SegmentedControl
          size="xs"
          w="fit-content"
          aria-label="How many decisions to replay"
          value={String(limit)}
          onChange={(value) => {
            setLimit(REPLAY_LIMITS.find((n) => String(n) === value) ?? REPLAY_LIMITS[1]);
          }}
          data={REPLAY_LIMITS.map((n) => ({ value: String(n), label: `Last ${String(n)}` }))}
        />
        <Text size="xs" c="dimmed">
          Replays {counted(data.calls, 'decision')} with a known outcome, of{' '}
          {counted(data.logged, 'call')} logged in the last {data.keptDays} days.
        </Text>
        <Checkbox.Group label="Makers to Ask" value={chosen} onChange={setTicked}>
          <Stack gap={6} mt={6}>
            {makers.map((maker) => (
              <Checkbox
                key={maker.name}
                size="xs"
                value={maker.name}
                label={`${maker.name}: ${counted(maker.models, 'model')}, up to ${formatDecisionUsd(maker.maxUsd)}`}
              />
            ))}
          </Stack>
        </Checkbox.Group>
        <Text size="xs">
          {picked.length === 0
            ? 'Tick a maker to ask its models. Nothing is sent until you run the replay.'
            : `Running sends ${SENDS[decision]} to ${picked.map((m) => m.name).join(', ')} through OpenRouter, billed to “${data.account ?? ''}”.`}
        </Text>
        <Group gap="xs">
          <Button
            size="xs"
            disabled={picked.length === 0 || running !== null || preview.isPlaceholderData}
            loading={start.isPending}
            onClick={() => {
              start.mutate({ decision, limit, makers: chosen, maxUsd });
            }}
          >
            {picked.length === 0 ? 'Run Replay' : `Run Replay · up to ${formatDecisionUsd(maxUsd)}`}
          </Button>
        </Group>
      </>
    );
  };

  return (
    <Stack gap="xs">
      {controls()}
      {start.isError ? (
        <Text size="xs" c="red" role="alert">
          {messageOf(start.error)}
        </Text>
      ) : null}
      {running === null ? null : running.decision === decision ? (
        <Stack gap={4}>
          <Text size="xs" role="status">
            Asking models: {running.modelsDone} of {running.models} done
          </Text>
          <Progress
            size="sm"
            aria-label="Replay progress"
            value={running.models === 0 ? 0 : (running.modelsDone / running.models) * 100}
          />
        </Stack>
      ) : (
        <Text size="xs" c="dimmed">
          A replay of another decision is running.
        </Text>
      )}
      {results.length === 0 ? null : <Results results={results} current={current} />}
    </Stack>
  );
}

/** A decision's replay: other decision models asked its logged calls, scored against what happened. */
export function ReplaySection({
  decision,
  current,
}: {
  readonly decision: AskedDecision;
  readonly current: string;
}) {
  if (!isReplayDecision(decision))
    return (
      <Text size="xs" c="dimmed">
        No score: 10db records nothing after this decision that says whether an answer was right, so
        other models can’t be tried on it.
      </Text>
    );
  return <Replay decision={decision} current={current} />;
}
