import { WatchpointCoverageState, type WatchpointCoverage } from '@10db/contracts';
import { Skeleton, Text } from '@mantine/core';

/** How many files a count covers: a skeleton while it is read, and "No files here", dimmed, when it is none. */
export function CoverageCount({ coverage }: { readonly coverage: WatchpointCoverage | undefined }) {
  if (coverage === undefined || coverage.state === WatchpointCoverageState.Counting)
    // An img, not a status: every row has one, and a live region per row would announce them all.
    return <Skeleton h={12} w={64} role="img" aria-label="Counting the files" />;
  if (coverage.state === WatchpointCoverageState.Unreadable)
    return (
      <Text size="xs" c="dimmed">
        Not counted
      </Text>
    );
  if (coverage.files === 0 && !coverage.partial)
    return (
      <Text size="xs" c="dimmed">
        No files here
      </Text>
    );
  if (coverage.files === 0)
    return (
      <Text size="xs" c="dimmed">
        Not counted
      </Text>
    );
  const files = `${String(coverage.files)} file${coverage.files === 1 ? '' : 's'}`;
  if (coverage.asks)
    return (
      <Text size="xs">
        {coverage.files === coverage.repoFiles ? 'Asks about every file' : `Asks about ${files}`}
      </Text>
    );
  return <Text size="xs">{coverage.partial ? `At least ${files}` : files}</Text>;
}
