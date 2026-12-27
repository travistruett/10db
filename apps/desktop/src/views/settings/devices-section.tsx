import { DevicePlatform, SharingState, type DeviceDto } from '@10db/contracts';
import { Alert, Button, Stack, Table, Text } from '@mantine/core';
import { IconDevices } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useDevices, useRevokeDevice } from '../../daemon/device-queries';
import { useSharing } from '../../daemon/sharing-queries';
import { useRemoteHost } from '../../hosts/remote-host';
import { PairDeviceModal } from './pair-device-modal';
import { ConfirmModal } from '../../shell/confirm-modal';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { EmptyState } from '../../shell/empty-state';
import { RaisedPanel } from '../../shell/raised-panel';
import { fromNow, absoluteTime } from '../../shell/relative';
import { SettingsSectionKey } from './sections';
import { SettingsPageHeader } from './settings-page';
import { StackingTable } from '../../shell/record-table';

const PLATFORM_LABEL: Readonly<Record<DevicePlatform, string>> = {
  [DevicePlatform.Android]: 'Android',
  [DevicePlatform.Ios]: 'iOS',
  [DevicePlatform.Macos]: 'macOS',
  [DevicePlatform.Other]: 'Other',
};

/** The table's column titles, which its placeholder draws too while the devices load. */
const DEVICE_COLUMNS = {
  device: { title: 'Device' },
  paired: { title: 'Paired' },
  lastUsed: { title: 'Last Used' },
  actions: { title: '' },
} as const;

/** The table's scroll width, kept by its placeholder. */
const DEVICES_MIN_WIDTH = 560;

/** Settings › Devices: the phones and Macs paired to this Mac, each with Revoke. */
export function DevicesSection() {
  const devices = useDevices();
  const revoke = useRevokeDevice();
  const [revoking, setRevoking] = useState<DeviceDto | null>(null);
  const [pairing, setPairing] = useState(false);
  const ready = useSharing().data?.state === SharingState.Ready;
  const host = useRemoteHost();
  const rows = devices.data ?? [];
  return (
    <Stack gap="md">
      <SettingsPageHeader
        sectionKey={SettingsSectionKey.Devices}
        actions={
          <Button
            disabled={!ready}
            onClick={() => {
              setPairing(true);
            }}
          >
            {ready ? 'Pair a Device' : 'Finish Remote Access first'}
          </Button>
        }
      />
      <PairDeviceModal
        opened={pairing}
        onClose={() => {
          setPairing(false);
        }}
      />
      {devices.isPending ? (
        <PageLoading
          shape={PageLoadingShape.Table}
          label="Loading devices"
          columns={Object.values(DEVICE_COLUMNS)}
          minWidth={DEVICES_MIN_WIDTH}
          rows={3}
          cellLines={2}
          verticalSpacing="sm"
          horizontalSpacing="md"
        />
      ) : null}
      {devices.isError ? (
        <Alert color="red" title="Couldn't load devices">
          {devices.error.message}
        </Alert>
      ) : null}
      {devices.isSuccess && rows.length === 0 ? (
        <EmptyState icon={IconDevices} title="No devices paired">
          A phone or another Mac you pair shows here.
        </EmptyState>
      ) : null}
      {rows.length > 0 ? (
        <RaisedPanel>
          <StackingTable minWidth={DEVICES_MIN_WIDTH}>
            <Table verticalSpacing="sm" horizontalSpacing="md">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{DEVICE_COLUMNS.device.title}</Table.Th>
                  <Table.Th>{DEVICE_COLUMNS.paired.title}</Table.Th>
                  <Table.Th>{DEVICE_COLUMNS.lastUsed.title}</Table.Th>
                  <Table.Th aria-label="Actions" />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((device) => (
                  <Table.Tr key={device.id}>
                    <Table.Td data-lead="">
                      <Text size="sm" fw={500}>
                        {device.label}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {PLATFORM_LABEL[device.platform]}
                      </Text>
                    </Table.Td>
                    <Table.Td data-label={DEVICE_COLUMNS.paired.title}>
                      <Text size="sm" title={absoluteTime(device.createdAt)}>
                        {dayjs(device.createdAt).format('MMM D')}
                      </Text>
                    </Table.Td>
                    <Table.Td data-label={DEVICE_COLUMNS.lastUsed.title}>
                      <Text size="sm">
                        {device.lastUsedAt === null ? 'Never' : fromNow(device.lastUsedAt)}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Button
                        size="compact-sm"
                        variant="default"
                        color="red"
                        aria-label={`Revoke ${device.label}`}
                        onClick={() => {
                          revoke.reset();
                          setRevoking(device);
                        }}
                      >
                        Revoke
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </StackingTable>
        </RaisedPanel>
      ) : null}
      <ConfirmModal
        opened={revoking !== null}
        title={`Revoke ${revoking?.label ?? 'this device'}?`}
        confirmLabel="Revoke"
        destructive
        loading={revoke.isPending}
        error={revoke.isError ? revoke.error.message : null}
        onCancel={() => {
          setRevoking(null);
        }}
        onConfirm={() => {
          if (revoking === null) return;
          revoke.mutate(revoking.id, {
            onSuccess: () => {
              setRevoking(null);
            },
          });
        }}
      >
        {`${revoking?.label ?? 'This device'} loses access to ${host === null ? "this Mac's" : `${host.name}'s`} 10db at once. It can pair again with a new code. If you lost it, also look for a device here, or a link or link service in Remote Access, that you didn't add.`}
      </ConfirmModal>
    </Stack>
  );
}
