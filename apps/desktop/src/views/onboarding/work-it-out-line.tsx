import { AppPreviewHealthState, OnboardingState, type ProjectId } from '@10db/contracts';
import { Button, Group, Text } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { isRunning, useAppStatuses } from '../../daemon/onboarding-queries';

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
 * unchecked, Review for a proof not yet committed. The checklist opens inline.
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
  // An open checklist can always be closed, whatever the line would say.
  const line = found ?? (open ? { words: '', action: '' } : null);
  if (line === null) return null;
  return (
    <Group gap="xs" wrap="nowrap" data-work-it-out-line>
      <Text size="sm" c="dimmed">
        {line.words}
      </Text>
      <Button
        variant="subtle"
        size="compact-xs"
        onClick={() => {
          void navigate({
            to: '/workbench',
            // Keeps the Workbench's other params (task, tasks, goal) and toggles only the checklist.
            search: (prev) => {
              const { workItOut: _shown, ...rest } = prev;
              return open ? rest : { ...rest, workItOut: true as const };
            },
          });
        }}
      >
        {open ? 'Hide Checklist' : line.action}
      </Button>
    </Group>
  );
}
