import { Group, Loader, Text } from '@mantine/core';
import { useLoadingDelayElapsed } from '../shell/page-loading';
import { HostScreen } from './host-screen';

/**
 * What the window shows while the shell says which Mac it shows, which can wait on a Keychain dialog. Nothing for
 * the first moment, so a quick answer never flashes it.
 */
export function HostStateLoading() {
  const late = useLoadingDelayElapsed();
  return (
    <HostScreen>
      {late ? (
        <Group gap="sm" justify="center" role="status">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">
            Finding the Mac this window shows…
          </Text>
        </Group>
      ) : null}
    </HostScreen>
  );
}
