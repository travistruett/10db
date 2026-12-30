import {
  Group,
  SegmentedControl,
  Switch,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { useTidyUp } from '../../conversation/tidy-switch';
import { SettingRow, SettingsCard } from './setting-row';

const SCHEMES = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
] as const;

/** What this window keeps for itself: its theme, dark by default, and the tidy-up of dictation. */
export function AppearanceSection() {
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('dark');
  const tidy = useTidyUp();
  return (
    <SettingsCard>
      <SettingRow label="Theme" description="The window's title bar follows it too.">
        <Group justify="flex-end">
          <SegmentedControl
            aria-label="Theme"
            value={scheme}
            data={[...SCHEMES]}
            onChange={setColorScheme}
          />
        </Group>
      </SettingRow>
      <SettingRow
        label="Tidy Up Dictation"
        description="Your project's account fixes misheard names and punctuation."
      >
        <Group justify="flex-end">
          <Switch
            aria-label="Tidy Up Dictation"
            checked={tidy.on}
            onChange={(event) => {
              tidy.set(event.currentTarget.checked);
            }}
          />
        </Group>
      </SettingRow>
    </SettingsCard>
  );
}
