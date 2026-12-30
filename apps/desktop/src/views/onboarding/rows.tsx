import {
  OnboardingRowState,
  OnboardingStep,
  type OnboardingRow,
  type OnboardingRunDto,
  type ProjectId,
} from '@10db/contracts';
import { Accordion, Box, Code, Group, Loader, Stack, Text, VisuallyHidden } from '@mantine/core';
import { IconCheck, IconMinus, IconX } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { REPAIR_BRANCH } from './repair-branch';
import { useOnboardingLog } from '../../daemon/onboarding-queries';
import { CodeSpans } from '../../shell/code-spans';
import { elapsedWords } from './elapsed-words';
import { RepairLog } from './repair-log';
import { stepSentence, foldedSteps } from './repair-words';

const MARK = 18;

/** One row's mark: done, working, waiting, failed, being fixed or skipped. Each is as wide as the next, so the names line up. */
export function Mark({ state }: { readonly state: OnboardingRowState }) {
  switch (state) {
    case OnboardingRowState.Passed:
      return (
        <Box c="green" display="flex" aria-hidden>
          <IconCheck size={MARK} stroke={2} />
        </Box>
      );
    case OnboardingRowState.Running:
      return <Loader size={MARK - 4} m={2} aria-hidden />;
    case OnboardingRowState.Fixing:
      return <Loader size={MARK - 4} m={2} color="violet" aria-hidden />;
    case OnboardingRowState.Failed:
      return (
        <Box c="red" display="flex" aria-hidden>
          <IconX size={MARK} stroke={2} />
        </Box>
      );
    case OnboardingRowState.Skipped:
      return (
        <Box c="dimmed" display="flex" aria-hidden>
          <IconMinus size={MARK} stroke={1.5} />
        </Box>
      );
    case OnboardingRowState.Waiting:
      return (
        <Box
          aria-hidden
          w={MARK - 4}
          h={MARK - 4}
          m={2}
          style={{
            borderRadius: '50%',
            border: '2px dashed var(--mantine-color-default-border)',
          }}
        />
      );
  }
}

const STATE_WORDS: Readonly<Record<OnboardingRowState, string>> = {
  [OnboardingRowState.Waiting]: 'waiting',
  [OnboardingRowState.Running]: 'running',
  [OnboardingRowState.Passed]: 'done',
  [OnboardingRowState.Failed]: 'failed',
  [OnboardingRowState.Fixing]: 'being fixed',
  [OnboardingRowState.Skipped]: 'skipped',
};

/** A working row's time, counted from its start every second so it moves between refetches; an ended row's is the daemon's. */
function Elapsed({ row }: { readonly row: OnboardingRow }) {
  const working =
    (row.state === OnboardingRowState.Running || row.state === OnboardingRowState.Fixing) &&
    row.startedAt !== null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!working) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [working]);
  const ms =
    working && row.startedAt !== null
      ? Math.max(0, now - Date.parse(row.startedAt))
      : row.elapsedMs;
  return <>{ms === null ? '' : elapsedWords(ms)}</>;
}

/** How near its end, in px, the log still counts as at the end. */
const END_SLACK = 16;

/**
 * The live log of what runs now, read every 2 s while the step is open, in a box that scrolls. It follows the
 * newest line until the builder scrolls up, and again once they return to the end. Until the log has text it
 * shows the row's own last line.
 */
function Log({
  projectId,
  lastLine,
}: {
  readonly projectId: ProjectId;
  readonly lastLine: string;
}) {
  const log = useOnboardingLog(projectId);
  const text = [log.data?.text, lastLine].find(Boolean) ?? 'Nothing logged yet.';
  const box = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  useEffect(() => {
    if (following.current && box.current !== null) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);
  return (
    <Code
      block
      ref={box}
      fz="xs"
      mah={180}
      style={{ overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
      tabIndex={0}
      aria-label="Log"
      onScroll={({ currentTarget: at }) => {
        following.current = at.scrollHeight - at.scrollTop - at.clientHeight < END_SLACK;
      }}
    >
      {text}
    </Code>
  );
}

/** What shows in the step's one line under its name while it is closed: the fact it found or what it does now; a failure's sentence is the card below the steps. */
export function summaryOf(row: OnboardingRow, run: OnboardingRunDto): string {
  if (row.state === OnboardingRowState.Fixing) {
    const last = foldedSteps(row.repairSteps).at(-1);
    const count = `${String(row.repairSteps.length)} ${row.repairSteps.length === 1 ? 'step' : 'steps'}`;
    return last === undefined ? 'Repairing' : `Repairing · ${count} · last: ${stepSentence(last)}`;
  }
  if (row.state === OnboardingRowState.Running && row.lastLine !== '') return row.lastLine;
  if (row.step === OnboardingStep.Read && run.facts.length > 0)
    return run.facts.map((fact) => fact.line).join(' · ');
  return '';
}

/** Whether the step's panel has anything to show: a step with nothing stays closed and has no chevron. */
const hasDetail = (row: OnboardingRow, run: OnboardingRunDto): boolean =>
  row.state === OnboardingRowState.Running ||
  row.state === OnboardingRowState.Fixing ||
  (row.step === OnboardingStep.Read && run.facts.length > 0);

/** Whether the step's panel opens by itself: a step that works or failed, until the builder says otherwise. */
const opensItself = (state: OnboardingRowState): boolean =>
  state === OnboardingRowState.Running ||
  state === OnboardingRowState.Fixing ||
  state === OnboardingRowState.Failed;

function Panel({ row, run }: { readonly row: OnboardingRow; readonly run: OnboardingRunDto }) {
  const running = row.state === OnboardingRowState.Running;
  const reading = row.step === OnboardingStep.Read;
  return (
    <Stack gap={4}>
      {reading && run.facts.length > 0 ? (
        <Stack component="ul" gap={2} m={0} p={0} style={{ listStyle: 'none' }}>
          {run.facts.map((fact) => (
            <Text component="li" size="xs" c="dimmed" key={fact.line}>
              <CodeSpans text={fact.line} />
            </Text>
          ))}
        </Stack>
      ) : null}
      {running ? <Log projectId={run.projectId} lastLine={row.lastLine} /> : null}
      {row.state === OnboardingRowState.Fixing ? (
        <Text size="xs" c="dimmed">
          Working on a copy, branch <Code>{REPAIR_BRANCH}</Code>. Your folder is unchanged.
        </Text>
      ) : null}
      {row.state === OnboardingRowState.Fixing && row.repairSteps.length > 0 ? (
        <RepairLog steps={row.repairSteps} />
      ) : null}
    </Stack>
  );
}

/**
 * The run's steps in order as an accordion: each control has its mark, name and time, and under the name one line
 * while the step is closed; the panel has the detail. A step that works or failed is open, a done one closed, and what the builder opened or closed stays so
 * through every refetch (keyed by step).
 */
export function Rows({ run }: { readonly run: OnboardingRunDto }) {
  const [chosen, setChosen] = useState<Readonly<Partial<Record<OnboardingStep, boolean>>>>({});
  const isOpen = (row: OnboardingRow) =>
    hasDetail(row, run) && (chosen[row.step] ?? opensItself(row.state));
  return (
    <Accordion
      multiple
      chevronPosition="right"
      variant="default"
      aria-label="Steps"
      value={run.rows.filter(isOpen).map((row) => row.step)}
      onChange={(values) => {
        setChosen(Object.fromEntries(run.rows.map((row) => [row.step, values.includes(row.step)])));
      }}
    >
      {run.rows.map((row) => {
        // The open panel says the same and more.
        const summary = isOpen(row) ? '' : summaryOf(row, run);
        return (
          <Accordion.Item
            key={row.step}
            value={row.step}
            data-step={row.step}
            data-state={row.state}
          >
            <Accordion.Control
              icon={<Mark state={row.state} />}
              chevron={hasDetail(row, run) ? undefined : <span />}
            >
              <Group gap="sm" wrap="nowrap" justify="space-between">
                <Box style={{ minWidth: 0, flex: 1 }}>
                  <Text size="sm" fw={500}>
                    {row.label}
                    <VisuallyHidden>{` (${STATE_WORDS[row.state]})`}</VisuallyHidden>
                  </Text>
                  {summary === '' ? null : (
                    <Text size="xs" c="dimmed" truncate="end" mt={2}>
                      <CodeSpans text={summary} />
                    </Text>
                  )}
                </Box>
                <Text size="xs" c="dimmed" ff="monospace" mr={8} style={{ flexShrink: 0 }}>
                  <Elapsed row={row} />
                </Text>
              </Group>
            </Accordion.Control>
            <Accordion.Panel>
              <Panel row={row} run={run} />
            </Accordion.Panel>
          </Accordion.Item>
        );
      })}
    </Accordion>
  );
}
