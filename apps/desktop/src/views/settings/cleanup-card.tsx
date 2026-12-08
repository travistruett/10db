import { CleanupKind, type CleanupItem, type CleanupReport } from '@10db/contracts';
import { Box, Group, Stack, Text } from '@mantine/core';
import { useCleanupReport } from '../../daemon/queries';
import { fromNow, useNow } from '../../shell/relative';
import { HelpText } from './help-hint';
import { SettingRow, SettingsCard } from './setting-row';

/** The newest removals the card lists; the report keeps more. */
const SHOWN = 10;

const MB = 1_000_000;
const GB = 1_000_000_000;

/** Space as Finder counts it: "0 MB", "340 MB", "5.5 GB". */
function spaceText(bytes: number): string {
  if (bytes < GB) return `${String(Math.round(bytes / MB))} MB`;
  return `${(bytes / GB).toFixed(1)} GB`;
}

const KIND_LABEL: Readonly<Record<CleanupKind, string>> = {
  [CleanupKind.Worktree]: 'Folder',
  [CleanupKind.PushedBranch]: 'Branch on GitHub',
  [CleanupKind.Backup]: 'Backup',
};

function freedLine(of: Pick<CleanupReport, 'bytesFreed' | 'removedCount'>): string {
  const count = of.removedCount === 1 ? '1 item' : `${String(of.removedCount)} items`;
  return `${spaceText(of.bytesFreed)} freed · ${count} removed`;
}

/** What the first cleanup cleared: the leftovers from before 10db cleaned up by itself. */
function firstLine(first: CleanupReport['firstSweep'], now: number): string {
  if (first.finishedAt === null)
    return first.removedCount === 0
      ? 'Not run yet; it runs soon after 10db starts.'
      : `${freedLine(first)} so far`;
  return `${freedLine(first)} · ${fromNow(first.finishedAt, now)}`;
}

function lookLine(report: CleanupReport, now: number): string {
  if (report.lastSweptAt === null)
    return 'Not looked yet; the first look runs soon after 10db starts.';
  const held = report.held === 1 ? '1 folder' : `${String(report.held)} folders`;
  return `Looked ${fromNow(report.lastSweptAt, now)} · ${held} still in use`;
}

function RemovedRow({ item, now }: { readonly item: CleanupItem; readonly now: number }) {
  const size = item.bytes === null ? '' : ` · ${spaceText(item.bytes)}`;
  return (
    <Box px="md" py="xs">
      <Group justify="space-between" wrap="nowrap" gap="md">
        <Text size="xs" ff="monospace" truncate miw={0}>
          {item.name}
        </Text>
        <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
          {`${KIND_LABEL[item.kind]}${size} · ${fromNow(item.at, now)}`}
        </Text>
      </Group>
    </Box>
  );
}

/**
 * Settings › Capacity › Cleanup (`GET /settings/cleanup`): what the cleanup of finished work removed.
 * Every 6 hours 10db removes the worktree folders of batches that landed, were dropped or only keep
 * a cancelled run's work, which it saves first, and the branches on GitHub whose pull request merged
 * or closed; this card shows the space it freed, what the
 * first cleanup cleared of that, when it last looked, how many folders it left in use, and the newest
 * removals, which include the database backups an install pruned.
 */
export function CleanupCard() {
  const query = useCleanupReport();
  const now = useNow();
  const report = query.data;
  return (
    <SettingsCard
      title="Cleanup"
      description="Folders and branches of finished work, and old database backups, that 10db removed."
    >
      <SettingRow
        stacked
        label="Space Freed"
        {...(report === undefined ? {} : { description: freedLine(report) })}
        help={
          <>
            <HelpText>
              Every 6 hours 10db removes a task&apos;s worktree folder once its work has landed or
              been dropped or its run was cancelled, and its branch on GitHub once the pull request
              merged or closed.
            </HelpText>
            <HelpText>
              Kept: anything a running task, an open pull request or an open card uses. Saved work,
              a cancelled run&apos;s included, stays reachable in git after its folder goes, and
              starting the task again restores it.
            </HelpText>
          </>
        }
      >
        {null}
      </SettingRow>
      {report === undefined ? null : (
        <SettingRow
          stacked
          label="First Cleanup"
          description={firstLine(report.firstSweep, now)}
          help={
            <HelpText>
              What 10db cleared the first time it cleaned up, after the update that added cleanup:
              the folders, branches and old database backups left over from before. It is part of
              Space Freed.
            </HelpText>
          }
        >
          {null}
        </SettingRow>
      )}
      {report === undefined ? null : (
        <SettingRow stacked label="Last Look" description={lookLine(report, now)}>
          {null}
        </SettingRow>
      )}
      {report === undefined || report.recent.length === 0 ? null : (
        <Stack gap={0} py="xs">
          {report.recent.slice(0, SHOWN).map((item) => (
            <RemovedRow key={`${item.kind}:${item.name}:${item.at}`} item={item} now={now} />
          ))}
        </Stack>
      )}
      {query.isError ? (
        <Text size="xs" c="red" px="md" py="sm">
          {query.error.message}
        </Text>
      ) : null}
    </SettingsCard>
  );
}
