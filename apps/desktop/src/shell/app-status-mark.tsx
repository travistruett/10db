import {
  AppPreviewHealthState,
  OnboardingRowState,
  OnboardingState,
  type ProjectAppStatusDto,
  type ProjectId,
} from '@10db/contracts';
import { Box, RingProgress } from '@mantine/core';
import { isRunning, useAppStatuses, useOnboarding } from '../daemon/onboarding-queries';

const SIZE = 14;

export type AppStatusKind = 'running' | 'working' | 'failing' | 'no_app';

/**
 * What a project's sidebar row shows of its app: a ring while 10db works it out, then a green dot when it
 * works, a red ring when it doesn't and a grey dot when the repository has no app. Null shows nothing.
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
  failing: "The app doesn't work",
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

/** A project's app mark in the sidebar; nothing until the daemon has a status for it. */
export function AppStatusMark({ projectId }: { readonly projectId: ProjectId }) {
  const statuses = useAppStatuses();
  const kind = appStatusKind(statuses.data?.find((status) => status.projectId === projectId));
  if (kind === null) return null;
  return (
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
          style={
            kind === 'failing'
              ? { borderRadius: '50%', border: '2px solid var(--mantine-color-red-6)' }
              : {
                  borderRadius: '50%',
                  background:
                    kind === 'working'
                      ? 'var(--mantine-color-green-6)'
                      : 'var(--mantine-color-gray-5)',
                }
          }
        />
      )}
    </Box>
  );
}
