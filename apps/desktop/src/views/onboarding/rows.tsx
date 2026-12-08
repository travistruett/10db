import {
  OnboardingRowState,
  OnboardingStep,
  type OnboardingRow,
  type OnboardingRunDto,
  type ProjectId,
} from '@10db/contracts';
import { Box, Button, Code, Group, Loader, Stack, Text, VisuallyHidden } from '@mantine/core';
import { IconCheck, IconMinus, IconTool, IconX } from '@tabler/icons-react';
import { useState } from 'react';
import { useOnboardingLog } from '../../daemon/onboarding-queries';
import { CodeSpans } from '../../shell/code-spans';
import { elapsedWords } from './elapsed-words';

const MARK = 18;

/** One row's mark: done, working, waiting, failed, being fixed or skipped. */
function Mark({ state }: { readonly state: OnboardingRowState }) {
  switch (state) {
    case OnboardingRowState.Passed:
      return (
        <Box c="green" aria-hidden>
          <IconCheck size={MARK} stroke={2} />
        </Box>
      );
    case OnboardingRowState.Running:
      return <Loader size={MARK - 4} aria-hidden />;
    case OnboardingRowState.Fixing:
      return (
        <Box c="violet" aria-hidden>
          <IconTool size={MARK} stroke={1.8} />
        </Box>
      );
    case OnboardingRowState.Failed:
      return (
        <Box c="red" aria-hidden>
          <IconX size={MARK} stroke={2} />
        </Box>
      );
    case OnboardingRowState.Skipped:
      return (
        <Box c="dimmed" aria-hidden>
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

/** The live log of what runs now, read every 2 s while it is open. */
function Log({ projectId }: { readonly projectId: ProjectId }) {
  const log = useOnboardingLog(projectId, true);
  return (
    <Code block fz="xs" aria-label="What it is doing">
      {log.data?.text === undefined || log.data.text === '' ? 'Nothing logged yet.' : log.data.text}
    </Code>
  );
}

function Row({
  row,
  facts,
  projectId,
}: {
  readonly row: OnboardingRow;
  readonly facts: OnboardingRunDto['facts'];
  readonly projectId: ProjectId;
}) {
  const [shown, setShown] = useState(false);
  const running = row.state === OnboardingRowState.Running;
  const reading = row.step === OnboardingStep.Read;
  return (
    <Group
      component="li"
      align="flex-start"
      wrap="nowrap"
      gap="sm"
      py="xs"
      style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
      data-step={row.step}
      data-state={row.state}
    >
      <Box pt={1} style={{ flexShrink: 0 }}>
        <Mark state={row.state} />
      </Box>
      <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" fw={500}>
          {row.label}
          <VisuallyHidden>{` (${STATE_WORDS[row.state]})`}</VisuallyHidden>
        </Text>
        {reading && facts.length > 0 ? (
          <Stack component="ul" gap={2} m={0} p={0} style={{ listStyle: 'none' }}>
            {facts.map((fact) => (
              <Text component="li" size="xs" c="dimmed" key={fact.line}>
                <CodeSpans text={fact.line} />
              </Text>
            ))}
          </Stack>
        ) : null}
        {running && row.lastLine !== '' ? (
          <Code block fz="xs" data-last-line>
            {row.lastLine}
          </Code>
        ) : null}
        {running ? (
          <Button
            variant="subtle"
            size="compact-xs"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => {
              setShown(!shown);
            }}
          >
            {shown ? "Hide What It's Doing" : "Show What It's Doing"}
          </Button>
        ) : null}
        {running && shown ? <Log projectId={projectId} /> : null}
        {row.state === OnboardingRowState.Fixing && row.repairSteps.length > 0 ? (
          <Stack
            gap={2}
            pl="sm"
            style={{ borderLeft: '2px solid var(--mantine-color-violet-6)' }}
            aria-label="Recent steps of the setup session"
          >
            {row.repairSteps.map((step) => (
              <Text size="xs" key={step}>
                <CodeSpans text={step} />
              </Text>
            ))}
          </Stack>
        ) : null}
      </Stack>
      <Text size="xs" c="dimmed" ff="monospace" style={{ flexShrink: 0 }}>
        {row.elapsedMs === null ? '' : elapsedWords(row.elapsedMs)}
      </Text>
    </Group>
  );
}

/** The run's steps in order, each with its mark, its live line and its time. */
export function Rows({ run }: { readonly run: OnboardingRunDto }) {
  return (
    <Stack component="ol" gap={0} m={0} p={0} style={{ listStyle: 'none' }} aria-label="Steps">
      {run.rows.map((row) => (
        <Row key={row.step} row={row} facts={run.facts} projectId={run.projectId} />
      ))}
    </Stack>
  );
}
