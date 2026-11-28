import { DEFAULT_CAPACITY_SETTINGS, type CapacitySettingsDto } from '@10db/contracts';
import { Group, NumberInput, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useAccounts } from '../../daemon/account-queries';
import { useCapacitySettings, useSetCapacitySettings } from '../../daemon/capacity-queries';
import { useProjects } from '../../daemon/queries';
import { SettingRow, SettingsCard } from './setting-row';

const MACHINE_LABEL = 'Tasks at Once on This Mac';
const DISK_LABEL = 'Free Disk to Keep';

/** A number typed in a field, kept until the field is left, then saved when it is a valid, changed value. */
function SavedNumberInput({
  label,
  value,
  min,
  max,
  suffix,
  disabled,
  onSave,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly suffix?: string;
  readonly disabled: boolean;
  readonly onSave: (next: number) => void;
}) {
  // The caller keys this on the saved value, so a save from elsewhere replaces what is typed.
  const [draft, setDraft] = useState<number | string>(value);
  const commit = () => {
    if (typeof draft === 'number' && Number.isInteger(draft) && draft >= min && draft <= max) {
      if (draft !== value) onSave(draft);
    } else {
      setDraft(value);
    }
  };
  return (
    <NumberInput
      aria-label={label}
      value={draft}
      min={min}
      max={max}
      allowDecimal={false}
      allowNegative={false}
      clampBehavior="strict"
      disabled={disabled}
      {...(suffix === undefined ? {} : { suffix })}
      onChange={setDraft}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}

/** One read-only line per project or account: its name, and the cap set there. */
function CapList({
  rows,
}: {
  readonly rows: readonly { readonly id: string; readonly name: string; readonly cap: number }[];
}) {
  return (
    <Stack gap={2}>
      {rows.map((row) => (
        <Group key={row.id} justify="space-between" wrap="nowrap" gap="md">
          <Text size="sm" truncate>
            {row.name}
          </Text>
          <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
            {String(row.cap)}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

/** Settings › Capacity: what this Mac runs at once and the disk it keeps free, beside the caps that also apply. */
export function CapacitySection() {
  const capacity = useCapacitySettings();
  const save = useSetCapacitySettings();
  const projects = useProjects();
  const accounts = useAccounts();
  const current: CapacitySettingsDto = capacity.data ?? DEFAULT_CAPACITY_SETTINGS;
  const loaded = capacity.data !== undefined;
  const projectRows = (projects.data ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    cap: p.maxLanes,
  }));
  const accountRows = (accounts.data ?? [])
    .filter((a) => !a.archived)
    .map((a) => ({ id: a.id, name: a.label, cap: a.laneCap }));
  return (
    <Stack gap="xl">
      <SettingsCard>
        <SettingRow
          label={MACHINE_LABEL}
          description={`Across all projects. Default ${String(DEFAULT_CAPACITY_SETTINGS.machineLaneCap)}; applies from the next task start.`}
        >
          <SavedNumberInput
            key={current.machineLaneCap}
            label={MACHINE_LABEL}
            value={current.machineLaneCap}
            min={1}
            max={32}
            disabled={!loaded}
            onSave={(machineLaneCap) => {
              save.mutate({ ...current, machineLaneCap });
            }}
          />
        </SettingRow>
        <SettingRow
          label={DISK_LABEL}
          description={`New tasks wait while free disk is below this. Default ${String(DEFAULT_CAPACITY_SETTINGS.diskFloorGb)} GB.`}
        >
          <SavedNumberInput
            key={current.diskFloorGb}
            label={DISK_LABEL}
            value={current.diskFloorGb}
            min={1}
            max={10_000}
            suffix=" GB"
            disabled={!loaded}
            onSave={(diskFloorGb) => {
              save.mutate({ ...current, diskFloorGb });
            }}
          />
        </SettingRow>
      </SettingsCard>
      <SettingsCard
        title="Other Caps"
        description="The lowest of the three wins: this Mac, the project and the account."
      >
        <SettingRow
          label="Most Tasks at Once, per Project"
          description="Set in each project's General."
          stacked
        >
          {projectRows.length === 0 ? (
            <Text size="sm" c="dimmed">
              No projects yet.
            </Text>
          ) : (
            <CapList rows={projectRows} />
          )}
        </SettingRow>
        <SettingRow
          label="Most Tasks at Once, per Account"
          description="Set in each account's settings."
          stacked
        >
          {accountRows.length === 0 ? (
            <Text size="sm" c="dimmed">
              No accounts yet.
            </Text>
          ) : (
            <CapList rows={accountRows} />
          )}
        </SettingRow>
      </SettingsCard>
    </Stack>
  );
}
