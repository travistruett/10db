import {
  PassCopyState,
  PassCopyStep,
  type PassDto,
  type ProjectViewDto,
  type QueueWait,
} from '@10db/contracts';
import { Button, Code, Collapse, Group, Paper, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { withoutTerminalCodes } from '../../conversation';
import { usePassCopyLog } from '../../daemon/pass-queries';
import { useNow } from '../../shell/relative';
import { COPY_STEPS, copyWaitWords, elapsedWords, stepIndexOf, usualWords } from './copy-state';
import { StepState, StepsBar, type Step } from './steps-bar';

export interface CopyProgressProps {
  readonly project: ProjectViewDto;
  readonly pass: PassDto;
  /** What holds the copy back in 10db's queue (`PassViewDto.copyWait`); null while nothing does. */
  readonly wait: QueueWait | null;
  /** Try Again, and the start after Allow Localhost is on: the copy goes on from where it stopped. */
  readonly onRetry: () => Promise<unknown>;
  /** Allow Localhost on for the project (`PATCH /projects/:id`). */
  readonly onAllowLocalhost: () => Promise<unknown>;
  /** Discards the pass. */
  readonly onDiscard: () => void;
}

/** A failure before the app is started: its own sentence says all there is to say. */
const isOwnSentence = (step: PassCopyStep | null): boolean =>
  step === PassCopyStep.Cut || step === PassCopyStep.Install;

/**
 * When each state of the copy was first drawn, or last stopped waiting in the queue, so the running one
 * says how long it has worked, never how long it waited.
 */
function useStateSince(state: PassCopyState, waiting: boolean, now: number) {
  const [seen, setSeen] = useState<{
    state: PassCopyState;
    waiting: boolean;
    at: number;
    went: ReadonlySet<PassCopyState>;
  }>({ state, waiting, at: now, went: new Set([state]) });
  if (seen.state !== state || seen.waiting !== waiting)
    setSeen({ state, waiting, at: now, went: new Set(seen.went).add(state) });
  return seen;
}

/**
 * The start page's card while a pass's copy is made ready (spec §8): a line for each state reached with the
 * running one's elapsed time, the one-click ask for Allow Localhost, or why the copy failed and Try Again.
 * Never a command.
 */
export function CopyProgress(props: CopyProgressProps) {
  const { project, pass, wait, onRetry, onAllowLocalhost, onDiscard } = props;
  const { copy } = pass;
  const now = useNow(1000);
  const { at: since, went } = useStateSince(copy.state, wait !== null, now);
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
    <Button variant="default" size="xs" onClick={onDiscard} disabled={busy}>
      Discard
    </Button>
  );
  if (copy.state === PassCopyState.Failed) {
    const headline = `10db couldn't start ${project.name}'s app in a copy.`;
    return (
      <Paper withBorder radius="md" p="md" role="region" aria-label="The pass's copy">
        <Stack gap="sm">
          <Text fw={600}>
            {isOwnSentence(copy.failedStep) ? (copy.problem ?? headline) : headline}
          </Text>
          {!isOwnSentence(copy.failedStep) && copy.problem !== null ? (
            <Text size="sm">{copy.problem}</Text>
          ) : null}
          {copy.tried.map((line) => (
            <Text key={line} size="xs" c="dimmed">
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
              size="xs"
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
          <Text size="sm">{`This project's app needs Allow Localhost to show its pages.`}</Text>
          {refusal === null ? null : (
            <Text size="sm" c="red" role="alert">
              {refusal}
            </Text>
          )}
          <Group gap="sm">
            <Button
              size="xs"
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
            <Button variant="default" size="xs" onClick={onDiscard} disabled={busy}>
              Cancel
            </Button>
          </Group>
        </Stack>
      </Paper>
    );
  }
  const current = stepIndexOf(copy.state);
  // A step the queue holds says how long it has waited, not how long it has run.
  const waited = wait === null ? null : elapsedWords(now - Date.parse(wait.since));
  const elapsed =
    wait === null ? elapsedWords(now - since) : waited === null ? 'waiting' : `waiting ${waited}`;
  const usual = usualWords(copy, project.name, now);
  // A copy shows the setup and the put-back only when it reaches them; the rest always, then Ready.
  const shown = COPY_STEPS.filter(
    (step, n) =>
      (step.state !== PassCopyState.SettingUp && step.state !== PassCopyState.PuttingBack) ||
      n <= current ||
      went.has(step.state),
  );
  const at = shown.findIndex((step) => step.state === COPY_STEPS[current]?.state);
  const steps: Step[] = [
    ...shown.map((step, n) => ({
      key: step.state,
      label: step.label,
      state:
        n < at
          ? StepState.Done
          : n === at
            ? wait === null
              ? StepState.Running
              : StepState.Waiting
            : StepState.Todo,
      detail: n === at ? elapsed : null,
    })),
    { key: 'ready', label: 'Ready', state: StepState.Todo },
  ];
  return (
    <Paper withBorder radius="md" p="md" role="region" aria-label="The pass's copy">
      <Stack gap="sm">
        <StepsBar steps={steps} label="Starting the pass" />
        <Text size="sm" role="status">
          {wait === null
            ? COPY_STEPS[current]?.words(project.name, copy.dependencies)
            : copyWaitWords(wait, project.name)}
        </Text>
        {usual === null || wait !== null ? null : (
          <Text size="xs" c="dimmed">
            {usual}
          </Text>
        )}
        {copy.state === PassCopyState.Starting || copy.state === PassCopyState.SettingUp ? (
          <LiveLog pass={pass} />
        ) : null}
        <Group gap="sm">{discard}</Group>
      </Stack>
    </Paper>
  );
}

/** What the app command prints while the copy starts, masked by the daemon; read only while it is open. */
function LiveLog({ pass }: { readonly pass: PassDto }) {
  const [open, setOpen] = useState(false);
  const log = usePassCopyLog(pass.id, open);
  const tail = log.data?.tail ?? '';
  return (
    <Stack gap={4}>
      <Group>
        <Button
          variant="subtle"
          size="xs"
          aria-expanded={open}
          onClick={() => {
            setOpen((was) => !was);
          }}
        >
          {open ? "Hide what it's doing" : "Show what it's doing"}
        </Button>
      </Group>
      <Collapse expanded={open}>
        <Code
          block
          tabIndex={0}
          aria-label="What the copy's app command has printed"
          style={{ whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' }}
        >
          {tail.trim() === '' ? 'Nothing printed yet.' : withoutTerminalCodes(tail)}
        </Code>
      </Collapse>
    </Stack>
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
          {withoutTerminalCodes(tail)}
        </Text>
      ) : null}
    </Stack>
  );
}
