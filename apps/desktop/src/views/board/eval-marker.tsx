import {
  EvalCoverageState,
  type EvalCoverageSideDto,
  type EvalCoverageSuiteDto,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { Code, Group, Stack, Text } from '@mantine/core';
import { useTaskEvalCoverage } from '../../daemon/evals-queries';
import { LiveRunControls } from '../evals/live-run-modal';
import { BriefRow } from './brief-row';

// A task whose change touched a suite's covered code says where that suite stands: "not run" until the builder
// runs the suite's live command in their checkout after the task lands, then passing, failing or regressed. The
// drawer shows the results either side of the task; the card says only that one fails. Status is text, never a pill.

const STATE_WORDS: Readonly<Record<EvalCoverageState, string>> = {
  [EvalCoverageState.NotRun]: 'not run',
  [EvalCoverageState.Passing]: 'passing',
  [EvalCoverageState.Failing]: 'failing',
  [EvalCoverageState.Regressed]: 'regressed',
  [EvalCoverageState.EvalChanged]: 'the eval itself changed',
};

const STATE_COLOR: Readonly<Record<EvalCoverageState, string>> = {
  [EvalCoverageState.NotRun]: 'dimmed',
  [EvalCoverageState.Passing]: 'green',
  [EvalCoverageState.Failing]: 'red',
  [EvalCoverageState.Regressed]: 'red',
  [EvalCoverageState.EvalChanged]: 'yellow',
};

function resultWords(side: EvalCoverageSideDto | null, none: string): string {
  if (side === null) return none;
  const failing = side.models.filter((m) => !m.passed).map((m) => m.model);
  const verdict = side.passed
    ? 'passed'
    : `failed${failing.length > 0 ? ` (${failing.join(', ')})` : ''}`;
  return `${verdict}, ${side.at.slice(0, 10)}`;
}

function Suite({
  suite,
  projectId,
}: {
  readonly suite: EvalCoverageSuiteDto;
  readonly projectId: ProjectId;
}) {
  return (
    <Stack gap={4} data-testid="eval-coverage-suite">
      <Group gap="xs" wrap="nowrap" align="baseline">
        <Text size="sm" fw={600}>
          {suite.label}
        </Text>
        <Text size="sm" c={STATE_COLOR[suite.state]}>
          {STATE_WORDS[suite.state]}
        </Text>
      </Group>
      <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
        {`Changes ${suite.paths.join(', ')}`}
      </Text>
      <Text size="sm">{`Before: ${resultWords(suite.before, 'no result before this task')}`}</Text>
      <Text size="sm">
        {`After: ${resultWords(suite.after, 'none yet; run the live command in your checkout once it lands')}`}
      </Text>
      {suite.liveCommand === null ? null : <Code block>{suite.liveCommand}</Code>}
      {suite.liveCommand === null ? null : (
        <LiveRunControls projectId={projectId} suiteKey={suite.suiteKey} label="Run Now" />
      )}
    </Stack>
  );
}

/** The states in the order a row says them: what needs a look first. */
const STATE_ORDER: readonly EvalCoverageState[] = [
  EvalCoverageState.Regressed,
  EvalCoverageState.Failing,
  EvalCoverageState.EvalChanged,
  EvalCoverageState.NotRun,
  EvalCoverageState.Passing,
];

/** Where the touched suites stand, counted: "1 failing, 28 not run". */
function standing(suites: readonly EvalCoverageSuiteDto[]): string {
  return STATE_ORDER.flatMap((state) => {
    const n = suites.filter((s) => s.state === state).length;
    return n === 0 ? [] : [`${String(n)} ${STATE_WORDS[state]}`];
  }).join(', ');
}

/** The drawer's row, beside For You; nothing when the task touched no covered suite. */
export function TaskEvalCoverage({
  taskId,
  projectId,
}: {
  readonly taskId: TaskId | undefined;
  readonly projectId: ProjectId;
}) {
  const coverage = useTaskEvalCoverage(taskId).data;
  if (coverage === undefined || coverage.suites.length === 0) return null;
  return (
    <BriefRow label="Evals" value={standing(coverage.suites)} testId="eval-coverage">
      <Stack gap="md">
        {coverage.suites.map((suite) => (
          <Suite key={suite.suiteKey} suite={suite} projectId={projectId} />
        ))}
      </Stack>
    </BriefRow>
  );
}
