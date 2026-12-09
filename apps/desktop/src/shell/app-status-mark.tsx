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

/** The states the sidebar draws: only what needs the builder. An app that works, or no app, shows nothing. */
const DRAWN: ReadonlySet<AppStatusKind> = new Set(['running', 'failing']);

/**
 * What a project's app is, for its sidebar row: working it out, working, failing or no app. The row draws
 * only a ring while 10db works it out and a red ring when the app doesn't work (`DRAWN`). Null when unknown.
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
  running: 'Working out the app',
  working: 'The app works',
  failing: "The app doesn't work: open the Workbench's checklist",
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

/** A project's app mark in the sidebar, with its words on hover; nothing unless the app needs the builder. */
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
        {kind === 'running' ? (
          <Ring projectId={projectId} />
        ) : (
          <Box
            w={9}
            h={9}
            style={{ borderRadius: '50%', border: '2px solid var(--mantine-color-red-6)' }}
          />
        )}
      </Box>
    </Tooltip>
  );
}
