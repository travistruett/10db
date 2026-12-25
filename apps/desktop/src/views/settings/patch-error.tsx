import { Text } from '@mantine/core';
import { daemonMessage } from '../../daemon/client';

/** Why a decision's setting wasn't saved, under its control. */
export function PatchError({ error }: { readonly error: unknown }) {
  return (
    <Text size="xs" c="red" role="alert">
      {daemonMessage(error)}
    </Text>
  );
}
