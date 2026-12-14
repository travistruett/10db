import { EXPORT_LEAVES_OUT } from '@10db/contracts';
import { List, Stack, Text } from '@mantine/core';
import { useExportData } from '../../daemon/data-transfer-queries';
import { PickPathButton } from '../data-transfer/pick-path-button';
import { RestoreButton, RestoreReport, useRestoreFlow } from '../data-transfer/restore-from-export';
import { SettingRow, SettingsCard } from './setting-row';

/**
 * Settings › Backups, under the nightly copy: Export Data writes one file with 10db's database to a folder,
 * and says what the file leaves out; Restore From Export replaces this Mac's data with such a file.
 */
export function ExportRestoreCard() {
  const exporting = useExportData();
  const restore = useRestoreFlow();
  return (
    <SettingsCard title="Move to Another Mac">
      <SettingRow
        label="Export Data"
        description="One file with your projects, boards, tasks and settings, written while 10db runs."
        below={
          <Stack gap={4}>
            <Text size="xs" c="dimmed">
              Not in the file:
            </Text>
            <List size="xs" c="dimmed">
              {EXPORT_LEAVES_OUT.map((item) => (
                <List.Item key={item}>{item}</List.Item>
              ))}
            </List>
            <Text size="xs" c="dimmed">
              After moving, quit 10db on the old Mac, or both will work the same tasks.
            </Text>
            {exporting.isError ? (
              <Text size="xs" c="red" role="alert">
                {exporting.error.message}
              </Text>
            ) : null}
            {exporting.isSuccess ? (
              <Text size="xs" role="status">
                {`Exported to ${exporting.data.file}`}
              </Text>
            ) : null}
          </Stack>
        }
      >
        <PickPathButton
          kind="folder"
          label="Export Data"
          title="Choose a folder for the export"
          submitLabel="Export"
          loading={exporting.isPending}
          onPick={(dir) => {
            exporting.mutate(dir);
          }}
        />
      </SettingRow>
      <SettingRow
        label="Restore From Export"
        description="Replaces the data in 10db on this Mac with an export file."
        below={<RestoreReport flow={restore} />}
      >
        <RestoreButton flow={restore} />
      </SettingRow>
    </SettingsCard>
  );
}
