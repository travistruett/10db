import { KeepAwakeMode } from '@10db/contracts';
import { Alert, Group, SegmentedControl, Stack } from '@mantine/core';
import { useKeepAwake, useSetKeepAwake } from '../../daemon/queries';
import { SettingRow, SettingsCard } from './setting-row';

const MODES: readonly KeepAwakeMode[] = Object.values(KeepAwakeMode);

function isMode(value: string): value is KeepAwakeMode {
  return MODES.some((m) => m === value);
}

/** Short labels for the segmented control; the menu in the header spells each out. */
const SHORT_LABEL: Readonly<Record<KeepAwakeMode, string>> = {
  [KeepAwakeMode.Off]: 'Never',
  [KeepAwakeMode.WhileRunning]: 'While Tasks Run',
  [KeepAwakeMode.Always]: 'Always',
};

export function KeepAwakeSection() {
  const status = useKeepAwake();
  const setMode = useSetKeepAwake();
  return (
    <Stack gap="sm">
      <SettingsCard>
        <SettingRow
          label="Keep the Mac Awake"
          description={
            status.data?.active
              ? status.data.reachable
                ? 'Held awake by Stay Reachable.'
                : 'Keeping the Mac awake now.'
              : 'Not keeping the Mac awake now.'
          }
        >
          <Group justify="flex-end">
            <SegmentedControl
              aria-label="Keep the Mac Awake"
              value={status.data?.mode ?? ''}
              data={MODES.map((mode) => ({ value: mode, label: SHORT_LABEL[mode] }))}
              onChange={(value) => {
                if (isMode(value)) setMode.mutate(value);
              }}
            />
          </Group>
        </SettingRow>
      </SettingsCard>
      {setMode.isError ? <Alert color="red">{setMode.error.message}</Alert> : null}
    </Stack>
  );
}
