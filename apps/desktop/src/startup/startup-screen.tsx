import { Box, Button, Group, Stack, Text, Tooltip } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { useEffect, useState, type ReactNode } from 'react';
import { MarkLook, StartupMark } from './startup-mark';
import classes from './startup-screen.module.css';
import {
  currentStepText,
  formatAfter,
  openStartupLog,
  retryDaemonStart,
  startupSteps,
  StepOutcome,
  type ConnectionAttempt,
  type ShellStartup,
  type ShellStartupReader,
} from './startup-steps';

/** How long the first connection may take before the screen says it is slow: a launch is refused while 10db boots. */
export const SLOW_AFTER_MS = 4000;
/** How often the shell is asked how the daemon's start is going. */
const SHELL_POLL_MS = 1000;
/** Where the builder's choice to show the steps is kept, in this browser. */
const STEPS_OPEN_KEY = 'tendb.startup-steps-open';

export const StartupPhase = {
  Starting: 'starting',
  Slow: 'slow',
  CantStart: 'cant-start',
  Updating: 'updating',
  Filled: 'filled',
} as const;
export type StartupPhase = (typeof StartupPhase)[keyof typeof StartupPhase];

function phaseOf(input: {
  readonly answered: boolean;
  readonly shell: ShellStartup | null;
  readonly slow: boolean;
}): StartupPhase {
  if (input.answered) return StartupPhase.Filled;
  if (input.shell !== null && input.shell.exit !== null) return StartupPhase.CantStart;
  if (input.shell !== null && input.shell.updatingTo !== null) return StartupPhase.Updating;
  return input.slow ? StartupPhase.Slow : StartupPhase.Starting;
}

export interface StartupScreenProps {
  /** When the window loaded, in ms since the epoch; the steps' times count from it. */
  readonly loadedAt: number;
  readonly attempts: readonly ConnectionAttempt[];
  /** The daemon has answered: the mark fills. */
  readonly answered: boolean;
  readonly readShell: ShellStartupReader;
  /** What the screen adds once the first connection has failed and `helpAfterMs` has passed. */
  readonly help: ReactNode;
  readonly helpAfterMs: number;
}

/**
 * What the window shows until the daemon first answers: the 10db mark, "db" tracing and then filling,
 * one line naming the step, and the steps themselves one click away.
 */
export function StartupScreen({
  loadedAt,
  attempts,
  answered,
  readShell,
  help,
  helpAfterMs,
}: StartupScreenProps) {
  const [shell, setShell] = useState<ShellStartup | null>(null);
  const [slow, setSlow] = useState(false);
  const [helpDue, setHelpDue] = useState(false);
  const [stepsOpen, setStepsOpen] = useLocalStorage<boolean>({
    key: STEPS_OPEN_KEY,
    defaultValue: false,
    getInitialValueInEffect: false,
  });
  const lastError = attempts[attempts.length - 1]?.error ?? null;

  useEffect(() => {
    const timer = setTimeout(() => {
      setSlow(true);
    }, SLOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    if (help === undefined || help === null) return undefined;
    const timer = setTimeout(() => {
      setHelpDue(true);
    }, helpAfterMs);
    return () => {
      clearTimeout(timer);
    };
  }, [help, helpAfterMs]);
  useEffect(() => {
    if (answered) return undefined;
    let stopped = false;
    const poll = (): void => {
      readShell().then(
        (next) => {
          if (!stopped) setShell(next);
        },
        (error: unknown) => {
          console.warn("10db: could not read the shell's start status", error);
        },
      );
    };
    poll();
    const timer = setInterval(poll, SHELL_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [answered, readShell]);

  const phase = phaseOf({ answered, shell, slow });
  const exit = shell === null ? null : shell.exit;
  const stopped = phase === StartupPhase.CantStart && exit !== null ? exit.reason : null;
  const steps = startupSteps({ loadedAt, shell, attempts, answered, stopped });
  const look =
    phase === StartupPhase.Filled
      ? MarkLook.Filled
      : phase === StartupPhase.CantStart
        ? MarkLook.Failed
        : MarkLook.Tracing;

  return (
    <Box className={classes['screen']} data-phase={phase}>
      <StartupMark look={look} />
      <div className={classes['below']}>
        <Stack className={classes['status']} align="center" gap={6} role="status">
          <StatusLine phase={phase} shell={shell} lastError={lastError} />
        </Stack>
        {phase === StartupPhase.CantStart && exit !== null ? (
          <Stack align="center" gap="sm" maw={560} w="100%">
            {exit.detail === '' ? null : (
              <Box component="pre" className={classes['detail']}>
                {exit.detail}
              </Box>
            )}
            <Group gap="sm">
              <Button
                onClick={() => {
                  void retryDaemonStart().catch((error: unknown) => {
                    console.warn('10db: could not ask the shell to start the daemon again', error);
                  });
                }}
              >
                Try Again
              </Button>
              <Button
                variant="default"
                onClick={() => {
                  void openStartupLog().catch((error: unknown) => {
                    console.warn('10db: could not open the sidecar log', error);
                  });
                }}
              >
                Open Log
              </Button>
            </Group>
          </Stack>
        ) : null}
        {helpDue && lastError !== null && phase !== StartupPhase.CantStart ? (
          <Box maw={420} w="100%" px="md">
            {help}
          </Box>
        ) : null}
        <Button
          variant="subtle"
          color="gray"
          size="compact-xs"
          aria-expanded={stepsOpen}
          aria-controls="startup-steps"
          onClick={() => {
            setStepsOpen(!stepsOpen);
          }}
        >
          {stepsOpen ? 'Hide Steps' : 'Show Steps'}
        </Button>
        {stepsOpen ? (
          <ol className={classes['steps']} id="startup-steps" aria-label="Startup steps">
            {steps.map((step) => (
              <li key={step.key}>
                <div className={classes['step']}>
                  <Text
                    size="sm"
                    className={classes['stepLabel']}
                    {...(step.outcome === StepOutcome.Failed ? { c: 'red' } : {})}
                  >
                    {step.outcome === StepOutcome.Current ? `${step.label}…` : step.label}
                  </Text>
                  <Text size="xs" className={classes['stepTime']}>
                    {formatAfter(step.after)}
                  </Text>
                </div>
                {step.problem === null ? null : (
                  <Text size="xs" c="dimmed" className={classes['stuck']}>
                    {step.problem}
                  </Text>
                )}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </Box>
  );
}

function StatusLine({
  phase,
  shell,
  lastError,
}: {
  readonly phase: StartupPhase;
  readonly shell: ShellStartup | null;
  readonly lastError: string | null;
}) {
  switch (phase) {
    case StartupPhase.Filled:
      return <Text size="lg">10db is ready.</Text>;
    case StartupPhase.CantStart:
      return (
        <>
          <Text size="lg" fw={500}>
            10db couldn’t start.
          </Text>
          <Text size="sm" c="dimmed">
            {shell?.exit?.reason ?? ''}
          </Text>
        </>
      );
    case StartupPhase.Updating:
      return <Text size="lg">Installing the update…</Text>;
    case StartupPhase.Slow:
      return (
        <>
          <Text size="lg">Taking longer than usual.</Text>
          <Text size="sm" c="dimmed">
            10db keeps trying.
          </Text>
          <Details reason={lastError} />
        </>
      );
    case StartupPhase.Starting:
      return (
        <>
          <Text size="lg">{currentStepText(shell)}</Text>
          <Details reason={lastError} />
        </>
      );
  }
}

/** The reason an attempt failed is for the curious; what the builder needs is that 10db keeps trying. */
function Details({ reason }: { readonly reason: string | null }) {
  if (reason === null) return null;
  return (
    <Tooltip label={reason} multiline maw={480}>
      {/* Focusable, so the reason is there for the keyboard and a screen reader as well. */}
      <Text size="xs" c="dimmed" td="underline" tabIndex={0}>
        Details
      </Text>
    </Tooltip>
  );
}
