import { counted } from '@10db/contracts';
import type { WorkstreamId } from '@10db/contracts';
import { Stack } from '@mantine/core';
import { useWatchpointHits } from '../../daemon/watchpoint-queries';
import { BriefRow } from './brief-row';
import { WatchpointFolds, WholeDiff } from './watchpoint-folds';

// A task's For You: the changes that touch what the builder watches, one fold per watchpoint. The hunks are kept
// with the run, so a task that is Done still shows them. A run that touched nothing the builder watches shows
// nothing.

export function TaskForYou({ workstreamId }: { readonly workstreamId: WorkstreamId | undefined }) {
  const reading = useWatchpointHits(workstreamId).data;
  if (workstreamId === undefined || reading === undefined) return null;
  if (reading.skipped !== null)
    return <BriefRow label="For you" value="Couldn't read this run's changes" />;
  if (reading.hits.length === 0) return null;
  const files = reading.hits.reduce((n, h) => n + h.files.length, 0);
  return (
    <BriefRow
      label="For you"
      value={`${counted(reading.hits.length, 'watchpoint', 'watchpoints')}, ${counted(files, 'file', 'files')}`}
      testId="for-you"
    >
      <Stack gap="xs">
        <WatchpointFolds hits={reading.hits} open="asked" />
        {reading.canOpenDiff ? <WholeDiff workstreamId={workstreamId} size="compact-xs" /> : null}
      </Stack>
    </BriefRow>
  );
}
