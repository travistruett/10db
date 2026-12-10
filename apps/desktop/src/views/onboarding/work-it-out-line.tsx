import {
  AppPreviewHealthState,
  OnboardingState,
  OnboardingWhy,
  type ProjectId,
} from '@10db/contracts';
import { Button, Text } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { isRunning, useAppStatuses, useOnboarding } from '../../daemon/onboarding-queries';
import { GridLine } from '../../shell/line-grid';

/** The daemon's own re-proofs of an app that was set up: they run in the background and never gate a pass. */
const REPROOF: ReadonlySet<OnboardingWhy> = new Set([
  OnboardingWhy.FileChanged,
  OnboardingWhy.BaseMoved,
]);

/**
 * Whether the project's app was never set up, so a pass must wait: a first run that works or failed, or no run
 * with failing or unchecked health. A re-proof (`why`) of an app that was set up does not gate, even when it fails.
 */
export function appNeedsSetup(
  state: OnboardingState | null,
  health: AppPreviewHealthState,
  why: OnboardingWhy | null = null,
): boolean {
  if (isRunning(state) || state === OnboardingState.Failed)
    return why === null || !REPROOF.has(why);
  if (state !== null) return false;
  return health === AppPreviewHealthState.Failing || health === AppPreviewHealthState.Unchecked;
}

/** What the start page's line says about the project's app, or null when there is nothing to say. */
export function workItOutLine(
  state: OnboardingState | null,
  health: AppPreviewHealthState,
): { readonly words: string; readonly action: string } | null {
  if (isRunning(state)) return { words: 'Setting up the app.', action: 'Show App Setup' };
  if (state === OnboardingState.Proved) return { words: 'Not committed.', action: 'Review' };
  if (state === OnboardingState.NoApp) return null;
  if (state === OnboardingState.Failed)
    return { words: 'App setup failed.', action: 'Set Up Again' };
  if (state === OnboardingState.Committed) return null;
  if (health === AppPreviewHealthState.Failing || health === AppPreviewHealthState.Unchecked)
    return { words: "The app isn't set up yet.", action: 'Set Up the App' };
  return null;
}

/**
 * The Workbench start page's line for the app: Set Up the App when it isn't set up, is failing or is
 * unchecked, Review for a proof not yet committed. The checklist opens inline, and closes from its own card. One
 * line of the start bar's `LineGrid`.
 */
export function WorkItOutLine({
  projectId,
  open,
  card = false,
}: {
  readonly projectId: ProjectId;
  /** Whether the checklist is open; the address holds it (`?workItOut`), so a notification can open it too. */
  readonly open: boolean;
  /** Whether the setup card above the page already speaks for an app that needs setting up. */
  readonly card?: boolean;
}) {
  const navigate = useNavigate();
  const status = useAppStatuses().data?.find((s) => s.projectId === projectId);
  const why = useOnboarding(projectId).data?.why ?? null;
  const found = status === undefined ? null : workItOutLine(status.state, status.health);
  // While the checklist is open its card says it all, and closes itself.
  if (found === null || open) return null;
  if (card && status !== undefined && appNeedsSetup(status.state, status.health, why)) return null;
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
