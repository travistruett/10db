import type { PassTurnId } from '@10db/contracts';
import { Alert, Group, Stack, Text } from '@mantine/core';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { useTurnActivity } from '../../daemon/pass-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';

const CLOCK = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

export interface TurnLogDrawerProps {
  readonly turnId: PassTurnId;
  /** "Billing · Turn 1". */
  readonly title: string;
  readonly opened: boolean;
  readonly onClose: () => void;
}

/** Show Log (Workbench spec §4.3): the working turn's full activity, read when it opens. */
export function TurnLogDrawer({ turnId, title, opened, onClose }: TurnLogDrawerProps) {
  const activity = useTurnActivity(turnId, opened);
  return (
    <SurfaceDrawer
      opened={opened}
      onClose={onClose}
      label={title}
      title={title}
      // Followed while the builder goes on with the page's thread beside it.
      closeOnClickOutside={false}
    >
      {activity.isPending ? (
        <PageLoading shape={PageLoadingShape.Log} rows={8} label="Loading the log" />
      ) : null}
      {activity.isError ? (
        <Alert color="red" title="Couldn't load the log">
          {activity.error.message}
        </Alert>
      ) : null}
      {activity.isSuccess && activity.data.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nothing is logged for this turn yet.
        </Text>
      ) : null}
      {activity.isSuccess ? (
        <Stack gap={4}>
          {activity.data.map((row, index) => (
            // Rows have no id and never reorder: the log only grows at its end.
            <Group key={index} gap="sm" wrap="nowrap" align="baseline">
              <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                {CLOCK.format(new Date(row.at))}
              </Text>
              <Text size="sm">{row.summary}</Text>
            </Group>
          ))}
        </Stack>
      ) : null}
    </SurfaceDrawer>
  );
}
