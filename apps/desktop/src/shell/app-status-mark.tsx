import {
  AppPreviewHealthState,
  OnboardingRowState,
  OnboardingState,
  type ProjectAppStatusDto,
  type ProjectId,
} from '@10db/contracts';
import { Box, RingProgress, Tooltip } from '@mantine/core';
import { isRunning, useAppStatuses, useOnboarding } from '../daemon/onboarding-queries';

const SIZE = 14;

export type AppStatusKind = 'running' | 'working' | 'failing' | 'no_app';

/**
 * The sidebar draws only a setup under way. A failed setup shows on the Workbench's start page and nowhere else, so a
 * builder who never uses the Workbench is not told their app is broken.
 */
const DRAWN: ReadonlySet<AppStatusKind> = new Set(['running']);

/**
 * What a project's app is, for its sidebar row: being set up, working, failing or no app. The row draws only a
 * ring while it is set up (`DRAWN`). Null when unknown.
 */
export function appStatusKind(status: ProjectAppStatusDto | undefined): AppStatusKind | null {
  if (status === undefined) return null;
  if (isRunning(status.state)) return 'running';
  if (status.state === OnboardingState.Failed || status.health === AppPreviewHealthState.Failing)
    return 'failing';
  if (status.state === OnboardingState.NoApp) return 'no_app';
  if (
    status.state === OnboardingState.Proved ||
    status.state === OnboardingState.Committed ||
    status.health === AppPreviewHealthState.Working
  )
    return 'working';
  return null;
}

const WORDS: Readonly<Record<AppStatusKind, string>> = {
  running: 'Setting up the app',
  working: 'The app works',
  failing: "App setup didn't finish",
  no_app: 'No app found',
};

/** The ring, filled by how many of the run's steps are done. */
function Ring({ projectId }: { readonly projectId: ProjectId }) {
  const run = useOnboarding(projectId);
  const rows = run.data?.rows ?? [];
  const done = rows.filter(
    (row) => row.state === OnboardingRowState.Passed || row.state === OnboardingRowState.Skipped,
  ).length;
  const value = rows.length === 0 ? 10 : Math.max(10, (done / rows.length) * 100);
  return (
    <RingProgress
      size={SIZE}
      thickness={2}
      roundCaps
      sections={[{ value, color: 'blue' }]}
      rootColor="var(--mantine-color-default-border)"
    />
  );
}

/** A project's app mark in the sidebar while its setup runs, with its words on hover. */
export function AppStatusMark({ projectId }: { readonly projectId: ProjectId }) {
  const statuses = useAppStatuses();
  const kind = appStatusKind(statuses.data?.find((status) => status.projectId === projectId));
  if (kind === null || !DRAWN.has(kind)) return null;
  return (
    <Tooltip label={WORDS[kind]} withArrow>
      <Box
        role="img"
        aria-label={WORDS[kind]}
        data-app-status={kind}
        w={SIZE}
        h={SIZE}
        style={{
          flexShrink: 0,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ring projectId={projectId} />
      </Box>
    </Tooltip>
  );
}
