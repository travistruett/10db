import { OnboardingRowState, type ProjectId } from '@10db/contracts';
import { Box, RingProgress, Tooltip } from '@mantine/core';
import { isRunning, useAppStatuses, useOnboarding } from '../daemon/onboarding-queries';

const SIZE = 14;

const WORDS = 'Setting up the app';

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
      // Inline, the svg sits on a text baseline, a pixel below the row's centre.
      styles={{ svg: { display: 'block' } }}
    />
  );
}

/**
 * A project's app mark on the sidebar's UI Workbench link while its setup runs, with its words on hover. A failed setup shows on the
 * Workbench's start page and nowhere else, so a builder who never uses the Workbench is not told their app is broken.
 */
export function AppStatusMark({ projectId }: { readonly projectId: ProjectId }) {
  const statuses = useAppStatuses();
  const status = statuses.data?.find((each) => each.projectId === projectId);
  if (status === undefined || !isRunning(status.state)) return null;
  return (
    <Tooltip label={WORDS} withArrow>
      <Box
        role="img"
        aria-label={WORDS}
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
