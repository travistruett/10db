import {
  CapacityField,
  DEFAULT_CAPACITY_SETTINGS,
  GATE_SLOTS_MAX,
  type CapacitySettingsDto,
  type CapacitySettingsInput,
} from '@10db/contracts';
import { Alert, Button, Group, NumberInput, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useAccounts } from '../../daemon/account-queries';
import {
  useCapacitySettings,
  useMachineFacts,
  useSetCapacitySettings,
} from '../../daemon/capacity-queries';
import { useProjects } from '../../daemon/queries';
import { useRemoteHost } from '../../hosts/remote-host';
import { SettingRow, SettingsCard } from './setting-row';

/** The machine-wide limit's label, naming the Mac whose daemon it holds. */
const machineLabel = (host: string | null): string => `Tasks at Once on ${host ?? 'This Mac'}`;
const DISK_LABEL = 'Free Disk to Keep';
const MEMORY_LABEL = 'Memory Floor';
const GATES_LABEL = 'Gates at Once';
const GIB = 1024 ** 3;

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

/** The value suggested for this Mac under a limit, with Use when the limit differs from it. */
function Suggestion({
  label,
  mac,
  suggested,
  value,
  disabled,
  onUse,
}: {
  readonly label: string;
  /** "this Mac", or the host's name in a window that shows another Mac. */
  readonly mac: string;
  readonly suggested: number;
  readonly value: number;
  readonly disabled: boolean;
  readonly onUse: (next: number) => void;
}) {
  return (
    <Group gap="xs" wrap="nowrap">
      <Text size="sm" c="dimmed">
        Suggested for {mac}: {String(suggested)}
      </Text>
      {suggested === value ? null : (
        <Button
          size="compact-xs"
          variant="light"
          aria-label={`Use Suggested ${label}`}
          disabled={disabled}
          onClick={() => {
            onUse(suggested);
          }}
        >
          Use
        </Button>
      )}
    </Group>
  );
}

function fieldLabel(field: CapacityField, machineCap: string): string {
  switch (field) {
    case CapacityField.MachineLaneCap:
      return machineCap;
    case CapacityField.DiskFloorGb:
      return DISK_LABEL;
    case CapacityField.MemoryFloorGb:
      return MEMORY_LABEL;
    case CapacityField.GateSlots:
      return GATES_LABEL;
  }
}

/** Names the saved limits the daemon couldn't read, which run on the values shown, and saves those. */
function UnreadableAlert({
  fields,
  machineCap,
  saving,
  onSave,
}: {
  readonly fields: readonly CapacityField[];
  readonly machineCap: string;
  readonly saving: boolean;
  readonly onSave: () => void;
}) {
  return (
    <Alert color="yellow" title="10db couldn't read some saved limits">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">
          {fields.map((field) => fieldLabel(field, machineCap)).join(', ')}. 10db is using the
          values shown.
        </Text>
        <Button size="compact-sm" variant="default" loading={saving} onClick={onSave}>
          Save These Values
        </Button>
      </Stack>
    </Alert>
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

/**
 * Settings › Capacity: what this Mac runs at once and the disk it keeps free, with its cores, memory
 * and a suggested value for each limit (never applied alone), beside the caps that also apply.
 */
export function CapacitySection() {
  const capacity = useCapacitySettings();
  const machine = useMachineFacts();
  // The facts and suggestions are the daemon's Mac: in a remote window, the host's.
  const host = useRemoteHost();
  const machineCap = machineLabel(host?.name ?? null);
  const suggested = machine.data?.suggested;
  const factsLine = machine.data
    ? `${String(machine.data.cores)} cores · ${String(Math.round(machine.data.memoryBytes / GIB))} GB`
    : '';
  const save = useSetCapacitySettings();
  const projects = useProjects();
  const accounts = useAccounts();
  const current: CapacitySettingsDto = capacity.data ?? DEFAULT_CAPACITY_SETTINGS;
  const limits: CapacitySettingsInput = {
    machineLaneCap: current.machineLaneCap,
    diskFloorGb: current.diskFloorGb,
    memoryFloorGb: current.memoryFloorGb,
    gateSlots: current.gateSlots,
  };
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
      <SettingsCard title={host?.name ?? 'This Mac'} description={factsLine}>
        {current.unreadable.length === 0 ? null : (
          <UnreadableAlert
            fields={current.unreadable}
            machineCap={machineCap}
            saving={save.isPending}
            onSave={() => {
              save.mutate(limits);
            }}
          />
        )}
        <SettingRow
          label={machineCap}
          searchTerms={['Tasks at Once']}
          description={`Across all projects. Default ${String(DEFAULT_CAPACITY_SETTINGS.machineLaneCap)}; applies from the next task start.`}
          {...(suggested
            ? {
                below: (
                  <Suggestion
                    label={machineCap}
                    mac={host?.name ?? 'this Mac'}
                    suggested={suggested.machineLaneCap}
                    value={current.machineLaneCap}
                    disabled={!loaded}
                    onUse={(machineLaneCap) => {
                      save.mutate({ ...limits, machineLaneCap });
                    }}
                  />
                ),
              }
            : {})}
        >
          <SavedNumberInput
            key={current.machineLaneCap}
            label={machineCap}
            value={current.machineLaneCap}
            min={1}
            max={32}
            disabled={!loaded}
            onSave={(machineLaneCap) => {
              save.mutate({ ...limits, machineLaneCap });
            }}
          />
        </SettingRow>
        <SettingRow
          label={GATES_LABEL}
          description={`The most at once, across all projects. A project runs one at a time, a slow or untimed gate runs alone, and a busy Mac starts no second one. Default ${String(DEFAULT_CAPACITY_SETTINGS.gateSlots)}; a change applies now, and a running gate always finishes.`}
          {...(suggested
            ? {
                below: (
                  <Suggestion
                    label={GATES_LABEL}
                    mac={host?.name ?? 'this Mac'}
                    suggested={suggested.gateSlots}
                    value={current.gateSlots}
                    disabled={!loaded}
                    onUse={(gateSlots) => {
                      save.mutate({ ...limits, gateSlots });
                    }}
                  />
                ),
              }
            : {})}
        >
          <SavedNumberInput
            key={current.gateSlots}
            label={GATES_LABEL}
            value={current.gateSlots}
            min={1}
            max={GATE_SLOTS_MAX}
            disabled={!loaded}
            onSave={(gateSlots) => {
              save.mutate({ ...limits, gateSlots });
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
              save.mutate({ ...limits, diskFloorGb });
            }}
          />
        </SettingRow>
        <SettingRow
          label={MEMORY_LABEL}
          description={`New tasks wait while the container engine has less memory free than this. 0 turns it off. Default ${String(DEFAULT_CAPACITY_SETTINGS.memoryFloorGb)} GB.`}
        >
          <SavedNumberInput
            key={current.memoryFloorGb}
            label={MEMORY_LABEL}
            value={current.memoryFloorGb}
            min={0}
            max={1000}
            suffix=" GB"
            disabled={!loaded}
            onSave={(memoryFloorGb) => {
              save.mutate({ ...limits, memoryFloorGb });
            }}
          />
        </SettingRow>
      </SettingsCard>
      {save.isError ? <Alert color="red">{save.error.message}</Alert> : null}
      <SettingsCard
        title="Other Caps"
        description={`The lowest of the three wins: ${host?.name ?? 'this Mac'}, the project and the account.`}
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
