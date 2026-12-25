import { endedOnBranch, RunStopState, WorkstreamState } from '@10db/contracts';
import { Badge, Box, Tooltip, UnstyledButton } from '@mantine/core';
import type { ReactNode } from 'react';
import type { RunWithSteps } from '../../daemon/run-steps';
import { AUTO_STARTED_LABEL, AUTO_STARTED_LINE } from '../board/auto-started';
import { heldWords } from '../board/task-state';
import { ClippedText } from './clipped-text';
import classes from './factory-overview.module.css';
import { ModelBadge, StepProgress, stepLabel } from './stacked-bar';
import { StatusDot } from '../../shell/status-dot';
import { STEP_LABEL } from '../board/step-names';

const S = WorkstreamState;

/** What a run is doing, in a few words after its title. */
export function doing(ws: RunWithSteps): string {
  switch (ws.state) {
    case S.WaitingHuman:
      if (ws.nextAction.kind === 'base_red')
        return `Held: ${ws.nextAction.branch} is red, waits for it to change`;
      return ws.waitingOn === null
        ? 'Waiting on you'
        : `Question out with ${ws.waitingOn.names.join(', ')}`;
    case S.Failed:
      return ws.stopped?.state === RunStopState.Working
        ? 'Stopped · 10db is working out why'
        : whyStopped(ws);
    case S.Queued:
      // A notice says it in more words; else what the run waits for, as the Board's queue line has it.
      return ws.notice?.line ?? (ws.wait ? `Waiting ${ws.wait.line}` : 'Waiting for a free lane');
    case S.Held:
      return endedOnBranch(ws) ? 'Waits on you' : 'Held, not in the queue';
    case S.PausedLimit:
      return 'Paused until the usage limit resets';
    case S.Done:
      return 'Done';
    case S.Cancelled:
      return 'Cancelled';
    case S.Starting:
    case S.Running:
    case S.Verifying: {
      const held = heldWords(ws.wait);
      if (held !== null) return held;
      const step = ws.steps[ws.stepIndex];
      if (step === undefined) return ws.model;
      return `${step.role} ${String(ws.stepIndex + 1)}/${String(ws.steps.length)} · ${step.model}`;
    }
  }
}

/** Why a run stopped, in a line: 10db's words when it gave up on the run, else the reason's first sentence. */
export function whyStopped(
  run: Pick<RunWithSteps, 'stopped' | 'failureReason' | 'steps' | 'stepIndex'>,
): string {
  const why = run.stopped?.why ?? run.failureReason;
  if (why !== null) return /^[\s\S]*?[.!?](?=\s|$)/.exec(why.trim())?.[0] ?? why.trim();
  const step = run.steps[run.stepIndex];
  return step === undefined ? 'Stopped' : `Stopped at ${STEP_LABEL[step.role]}`;
}

export const LineTone = { You: 'you', Plain: 'plain' } as const;
export type LineTone = (typeof LineTone)[keyof typeof LineTone];

/**
 * One task inside a project, on the card's shared columns: its mark, title, step segments, state (the step
 * in words while it runs), model and when. A line with no step under way has no segments or model, so its
 * state takes their columns. The line opens the task; the mark sits outside that button, so a
 * failure's hover card is its own target. Actions, where a line has them, sit after the columns.
 */
export function TaskLine({
  mark,
  title,
  run,
  detail,
  tone = LineTone.Plain,
  when,
  action,
  onOpen,
}: {
  readonly mark: ReactNode;
  readonly title: string;
  /** Shows the step segments, step and model when the run is under way. */
  readonly run?: RunWithSteps | undefined;
  readonly detail: string;
  readonly tone?: LineTone;
  readonly when: string;
  readonly action?: ReactNode;
  readonly onOpen: () => void;
}) {
  // A held run says what it is held for in place of its step: nothing of it is moving.
  const running =
    run !== undefined &&
    heldWords(run.wait) === null &&
    (run.state === S.Running || run.state === S.Starting || run.state === S.Verifying)
      ? run
      : undefined;
  const step = running?.steps[running.stepIndex];
  return (
    <div className={classes['line']}>
      <div className={classes['cols']}>
        <span className={classes['lineMark']}>{mark}</span>
        <UnstyledButton className={classes['lineOpen']} onClick={onOpen}>
          <span className={classes['lineTitleCell']}>
            <ClippedText text={title} className={undefined} />
            {run?.pulledAt ? (
              <Tooltip label={AUTO_STARTED_LINE} withArrow multiline maw={320} openDelay={300}>
                <Badge size="xs" variant="light" color="gray" tt="none" fw={500} flex="none">
                  {AUTO_STARTED_LABEL}
                </Badge>
              </Tooltip>
            ) : null}
          </span>
          {running === undefined || step === undefined ? null : (
            <span className={classes['lineProgress']}>
              <StepProgress run={running} />
            </span>
          )}
          <ClippedText
            text={running === undefined ? detail : (stepLabel(running) ?? detail)}
            c={tone === LineTone.You ? 'yellow' : 'dimmed'}
            className={classes['lineState']}
            wide={step === undefined}
          />
          {step === undefined ? null : (
            <span className={classes['lineModel']}>
              <ModelBadge model={step.model} />
            </span>
          )}
          <span className={classes['when']}>{when}</span>
        </UnstyledButton>
      </div>
      {action === undefined ? null : <span className={classes['lineAction']}>{action}</span>}
    </div>
  );
}

/**
 * A dot with a ring: waits on the builder. The ring's gap takes `--ring-gap`, the tone it sits on (the
 * page's body unless a panel sets it).
 */
export function WaitRing() {
  return (
    <Box
      component="span"
      aria-hidden
      w={7}
      h={7}
      mx={3}
      style={{
        flex: 'none',
        display: 'inline-block',
        borderRadius: '50%',
        background: 'var(--mantine-color-yellow-filled)',
        boxShadow:
          '0 0 0 2px var(--ring-gap, var(--mantine-color-body)), 0 0 0 3.5px var(--mantine-color-yellow-filled)',
      }}
    />
  );
}

/** The mark for a run's line: a ring waits on the builder, a dot runs, green merged, gray waits. */
export function RunMark({ color }: { readonly color: string }) {
  if (color === 'yellow') return <WaitRing />;
  return <StatusDot color={color} />;
}
