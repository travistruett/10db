import { PassCopyState, PassCopyStep, type PassDto, type ProjectViewDto } from '@10db/contracts';
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { useState } from 'react';
import { useNow } from '../../shell/relative';
import { COPY_STEPS, elapsedWords, stepIndexOf } from './copy-state';

export interface CopyProgressProps {
  readonly project: ProjectViewDto;
  readonly pass: PassDto;
  /** Try Again, and the start after Allow Localhost is on: the copy goes on from where it stopped. */
  readonly onRetry: () => Promise<unknown>;
  /** Allow Localhost on for the project (`PATCH /projects/:id`). */
  readonly onAllowLocalhost: () => Promise<unknown>;
  /** Discards the pass. */
  readonly onDiscard: () => void;
}

/** When each state of the copy was first drawn, so the running one can say how long it has run. */
function useStateSince(state: PassCopyState, now: number): number {
  const [seen, setSeen] = useState<{ state: PassCopyState; at: number }>({ state, at: now });
  if (seen.state !== state) setSeen({ state, at: now });
  return seen.at;
}

/**
 * The start page's card while a pass's copy is made ready (spec §8): a line for each state reached with the
 * running one's elapsed time, the one-click ask for Allow Localhost, or why the copy failed and Try Again.
 * Never a command.
 */
export function CopyProgress(props: CopyProgressProps) {
  const { project, pass, onRetry, onAllowLocalhost, onDiscard } = props;
  const { copy } = pass;
  const now = useNow(1000);
  const since = useStateSince(copy.state, now);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setRefusal(null);
    try {
      await job();
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : 'The daemon refused.');
    } finally {
      setBusy(false);
    }
  };
  const discard = (
    <Button variant="default" size="sm" onClick={onDiscard} disabled={busy}>
      Discard
    </Button>
  );
  if (copy.state === PassCopyState.Failed) {
    const headline = `10db couldn't start ${project.name}'s app in a copy.`;
    return (
      <Paper withBorder radius="md" p="md" role="region" aria-label="The pass's copy">
        <Stack gap="sm">
          <Text fw={600}>
            {copy.failedStep === PassCopyStep.Cut ? (copy.problem ?? headline) : headline}
          </Text>
          {copy.failedStep !== PassCopyStep.Cut && copy.problem !== null ? (
            <Text size="sm">{copy.problem}</Text>
          ) : null}
          {copy.tried.map((line) => (
            <Text key={line} size="sm" c="dimmed">
              {line}
            </Text>
          ))}
          <FailureTail tail={copy.tail} />
          {refusal === null ? null : (
            <Text size="sm" c="red" role="alert">
              {refusal}
            </Text>
          )}
          <Group gap="sm">
            <Button
              size="sm"
              loading={busy}
              onClick={() => {
                void run(onRetry);
              }}
            >
              Try Again
            </Button>
            {discard}
          </Group>
        </Stack>
      </Paper>
    );
  }
  if (copy.state === PassCopyState.NeedsLocalhost) {
    return (
      <Paper withBorder radius="md" p="md" role="region" aria-label="The pass's copy">
        <Stack gap="sm">
          <Text size="sm">{`${project.name}'s app needs Allow Localhost to show its pages.`}</Text>
          {refusal === null ? null : (
            <Text size="sm" c="red" role="alert">
              {refusal}
            </Text>
          )}
          <Group gap="sm">
            <Button
              size="sm"
              loading={busy}
              onClick={() => {
                void run(async () => {
                  await onAllowLocalhost();
                  await onRetry();
                });
              }}
            >
              Allow Localhost
            </Button>
            <Button variant="default" size="sm" onClick={onDiscard} disabled={busy}>
              Cancel
            </Button>
          </Group>
        </Stack>
      </Paper>
    );
  }
  const current = stepIndexOf(copy.state);
  const elapsed = elapsedWords(now - since);
  return (
    <Paper withBorder radius="md" p="md" role="region" aria-label="The pass's copy">
      <Stack gap="sm">
        <Stack gap={4} role="status">
          {COPY_STEPS.slice(0, current + 1).map((step, n) => (
            <Group key={step.state} gap="xs" wrap="nowrap">
              {n < current ? <IconCheck size={14} stroke={1.5} aria-hidden /> : null}
              <Text size="sm" {...(n < current ? { c: 'dimmed' } : {})}>
                {step.words(project.name)}
                {n === current && elapsed !== null ? ` ${elapsed}` : ''}
              </Text>
            </Group>
          ))}
        </Stack>
        <Group gap="sm">{discard}</Group>
      </Stack>
    </Paper>
  );
}

/** The last lines of the failed step's output, behind Show More, as plain wrapped text. */
function FailureTail({ tail }: { readonly tail: string | null }) {
  const [shown, setShown] = useState(false);
  if (tail === null || tail.trim() === '') return null;
  return (
    <Stack gap={4}>
      <Group>
        <Button
          variant="subtle"
          size="xs"
          aria-expanded={shown}
          onClick={() => {
            setShown((open) => !open);
          }}
        >
          {shown ? 'Show Less' : 'Show More'}
        </Button>
      </Group>
      {shown ? (
        <Text
          size="xs"
          ff="monospace"
          tabIndex={0}
          aria-label="The failed step's output"
          style={{ whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' }}
        >
          {tail}
        </Text>
      ) : null}
    </Stack>
  );
}
