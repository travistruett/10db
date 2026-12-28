import { Alert, Container } from '@mantine/core';
import { IconRadar2 } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { DaemonRequestError } from '../../daemon/client';
import { ContentWidth } from '../../shell/content-width';
import { EmptyState } from '../../shell/empty-state';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { TitleRow } from '../../shell/title-row';

/** What a report's or a topic's page draws in place of it: gone, a failed read, or loading. */
export function RadarPageState({
  noun,
  error,
}: {
  readonly noun: 'Report' | 'Topic';
  /** The read's failure; null while it loads. */
  readonly error: Error | null;
}) {
  const navigate = useNavigate();
  const thing = noun.toLowerCase();
  const gone = error instanceof DaemonRequestError && error.status === 404;
  return (
    <Container size={ContentWidth.Reading} w="100%">
      <TitleRow title={noun} />
      {gone ? (
        <EmptyState
          icon={IconRadar2}
          title={`This ${thing} is gone.`}
          action={{
            label: 'All Reports',
            onClick: () => {
              void navigate({ to: '/radar' });
            },
          }}
        />
      ) : error !== null ? (
        <Alert color="red" title={`Couldn't load the ${thing}`}>
          {error.message}
        </Alert>
      ) : (
        <PageLoading shape={PageLoadingShape.Cards} rows={3} label={`Loading the ${thing}`} />
      )}
    </Container>
  );
}
