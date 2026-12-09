import { AppPreviewHealthState, OnboardingState, type ProjectId } from '@10db/contracts';
import { Button, Text } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { isRunning, useAppStatuses } from '../../daemon/onboarding-queries';
import { GridLine } from '../../shell/line-grid';

/** What the start page's line says about the project's app, or null when there is nothing to say. */
export function workItOutLine(
  state: OnboardingState | null,
  health: AppPreviewHealthState,
): { readonly words: string; readonly action: string } | null {
  if (isRunning(state)) return { words: 'Working out the app.', action: 'Show Checklist' };
  if (state === OnboardingState.Proved) return { words: 'Not committed.', action: 'Review' };
  if (state === OnboardingState.NoApp) return null;
  if (state === OnboardingState.Failed)
    return { words: "10db couldn't work out the app.", action: 'Work It Out' };
  if (state === OnboardingState.Committed) return null;
  if (health === AppPreviewHealthState.Failing || health === AppPreviewHealthState.Unchecked)
    return { words: "The app isn't worked out yet.", action: 'Work It Out' };
  return null;
}

/**
 * The Workbench start page's line for the app: Work It Out when it isn't worked out, is failing or is
 * unchecked, Review for a proof not yet committed. The checklist opens inline, and closes from its own card. One
 * line of the start bar's `LineGrid`.
 */
export function WorkItOutLine({
  projectId,
  open,
}: {
  readonly projectId: ProjectId;
  /** Whether the checklist is open; the address holds it (`?workItOut`), so a notification can open it too. */
  readonly open: boolean;
}) {
  const navigate = useNavigate();
  const status = useAppStatuses().data?.find((s) => s.projectId === projectId);
  const found = status === undefined ? null : workItOutLine(status.state, status.health);
  // While the checklist is open its card says it all, and closes itself.
  if (found === null || open) return null;
  const line = found;
  return (
    <GridLine
      data-work-it-out-line=""
      text={
        <Text size="sm" c="dimmed">
          {line.words}
        </Text>
      }
      link={
        <Button
          variant="subtle"
          size="compact-xs"
          onClick={() => {
            void navigate({
              to: '/workbench',
              // Keeps the Workbench's other params (task, tasks, goal) and opens the checklist.
              search: (prev) => ({ ...prev, workItOut: true as const }),
            });
          }}
        >
          {line.action}
        </Button>
      }
    />
  );
}
