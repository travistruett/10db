import {
  PassCopyState,
  PassCopyStep,
  AppStartChoice,
  PassCopyWaitKind,
  type AppAnswer,
  type PassDto,
  type ProjectViewDto,
  type QueueWait,
} from '@10db/contracts';
import { Button, Code, Collapse, Group, Paper, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { withoutTerminalCodes } from '../../conversation';
import { usePassCopyLog } from '../../daemon/pass-queries';
import { AppBudgetAskView } from '../../shell/app-budget-ask';
import { useNow } from '../../shell/relative';
import {
  COPY_STEPS,
  copyWaitWords,
  elapsedWords,
  SETUP_ACTION_STEP,
  stepIndexOf,
  usualWords,
} from './copy-state';
import { StepState, StepsBar, type Step } from './steps-bar';

export interface CopyProgressProps {
  readonly project: ProjectViewDto;
  readonly pass: PassDto;
  /** What holds the copy back in 10db's queue (`PassViewDto.copyWait`); null while nothing does. */
  readonly wait: QueueWait | null;
  /** The 10db.json setup action running in the copy now (`PassViewDto.copySetupAction`); null for none. */
  readonly setupAction: string | null;
  /** Try Again, and the start after Allow Localhost is on: the copy goes on from where it stopped. */
  readonly onRetry: (answer?: AppAnswer) => Promise<unknown>;
  /** Allow Localhost on for the project (`PATCH /projects/:id`). */
  readonly onAllowLocalhost: () => Promise<unknown>;
  /** Discards the pass. */
  readonly onDiscard: () => void;
}

/** A failure before the app is started: its own sentence says all there is to say. */
const isOwnSentence = (step: PassCopyStep | null): boolean =>
  step === PassCopyStep.Cut ||
  step === PassCopyStep.Install ||
  step === PassCopyStep.SetupAction ||
  step === PassCopyStep.PutBack;

/**
 * The start page's card while a pass's copy is made ready (spec §8): a line for each state reached with the
 * running one's elapsed time, the one-click ask for Allow Localhost, or why the copy failed and Try Again.
 * Never a command.
 */
export function CopyProgress(props: CopyProgressProps) {
  const { project, pass, wait, setupAction, onRetry, onAllowLocalhost, onDiscard } = props;
  const { copy } = pass;
  const now = useNow(1000);
  // The setup action runs while the copy reads `starting`; any other state has left it behind.
  const inSetup = copy.state === PassCopyState.Starting ? setupAction : null;
  // The daemon says when the copy entered its state, so reopening the Workbench never restarts the clock.
  const since = Date.parse(copy.phaseAt ?? copy.startedAt ?? '') || now;
  const memory = copy.wait?.kind === PassCopyWaitKind.Memory ? copy.wait : null;
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const logged = copy.state === PassCopyState.Starting || copy.state === PassCopyState.SettingUp;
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
  const waitSince = wait?.since ?? memory?.since ?? null;
  const waited = waitSince === null ? null : elapsedWords(now - Date.parse(waitSince));
  const elapsed =
    wait === null && memory === null
      ? elapsedWords(now - since)
      : waited === null
        ? 'waiting'
        : `waiting ${waited}`;
  const usual = usualWords(copy, project.name, now);
  // A copy shows the setup and the put-back only when it reaches them; the rest always, then Ready.
  const shown = COPY_STEPS.filter(
    (step, n) =>
      (step.state !== PassCopyState.SettingUp && step.state !== PassCopyState.PuttingBack) ||
      n === current,
  );

  const at = shown.findIndex((step) => step.state === COPY_STEPS[current]?.state);
  const stateSteps: Step[] = shown.map((step, n) => ({
    key: step.state,
    label: step.label,
    state:
      n < at
        ? StepState.Done
        : n > at || inSetup !== null
          ? StepState.Todo
          : wait === null && memory === null
            ? StepState.Running
            : StepState.Waiting,
    detail: n === at && inSetup === null ? elapsed : null,
  }));
  // A project whose 10db.json names a setup action shows it as its own stage, between the cut and the app.
  const setupStage: Step[] =
    project.repoFile?.actions.setup === undefined && inSetup === null
      ? []
      : [
          {
            key: SETUP_ACTION_STEP.key,
            label: SETUP_ACTION_STEP.label,
            state:
              inSetup !== null
                ? StepState.Running
                : current === 0
                  ? StepState.Todo
                  : StepState.Done,
            detail: inSetup === null ? null : elapsed,
          },
        ];
  const steps: Step[] = [
    ...stateSteps.slice(0, 1),
    ...setupStage,
    ...stateSteps.slice(1),
    { key: 'ready', label: 'Ready', state: StepState.Todo },
  ];
  return (
    <Paper withBorder radius="md" p="md" role="region" aria-label="The pass's copy">
      <Stack gap="sm">
        <StepsBar steps={steps} label="Starting the pass" />
        <Text size="sm" role="status" style={{ overflowWrap: 'anywhere' }}>
          {inSetup !== null
            ? SETUP_ACTION_STEP.words(inSetup)
            : memory !== null
              ? `Waiting for memory: ${memory.ask?.sentence ?? 'starting when another copy app stops or memory frees up.'}`
              : wait === null
                ? COPY_STEPS[current]?.words(project.name, copy.dependencies)
                : copyWaitWords(wait, project.name)}
        </Text>
        {memory !== null && memory.ask === null ? (
          <Button
            variant="default"
            size="xs"
            loading={busy}
            onClick={() => {
              void run(() => onRetry({ choice: AppStartChoice.Cancel, stops: null }));
            }}
          >
            Cancel
          </Button>
        ) : null}
        {memory?.ask == null ? null : (
          <AppBudgetAskView
            ask={memory.ask}
            busy={busy}
            onAnswer={(answer) => {
              void run(() => onRetry(answer));
            }}
            onCancel={() => {
              void run(() => onRetry({ choice: AppStartChoice.Cancel, stops: null }));
            }}
          />
        )}
        {refusal === null ? null : (
          <Text size="sm" c="red" role="alert">
            {refusal}
          </Text>
        )}
        {usual === null || wait !== null || memory !== null ? null : (
          <Text size="xs" c="dimmed">
            {usual}
          </Text>
        )}
        <Group justify="space-between" align="center" gap="sm" mt="md" wrap="nowrap">
          {logged ? (
            <Button
              variant="subtle"
              size="xs"
              px={0}
              aria-expanded={logOpen}
              onClick={() => {
                setLogOpen((was) => !was);
              }}
            >
              {logOpen ? "Hide what it's doing" : "Show what it's doing"}
            </Button>
          ) : (
            <span />
          )}
          {discard}
        </Group>
        {logged ? <LiveLog pass={pass} open={logOpen} /> : null}
      </Stack>
    </Paper>
  );
}

/**
 * What the copy's setup action or app command prints while the copy starts, or the setup agent's steps while
 * it works and nothing prints, masked by the daemon; read only while it is open. Its toggle is on the card's footer.
 */
function LiveLog({ pass, open }: { readonly pass: PassDto; readonly open: boolean }) {
  const log = usePassCopyLog(pass.id, open);
  const tail = log.data?.tail ?? '';
  return (
    <Collapse expanded={open}>
      <Code
        block
        tabIndex={0}
        aria-label="What the copy's setup is doing"
        style={{ whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' }}
      >
        {tail.trim() === '' ? 'Nothing to show yet.' : tail}
      </Code>
    </Collapse>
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
