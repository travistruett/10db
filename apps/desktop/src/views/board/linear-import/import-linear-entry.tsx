import { LinearVia, type ProjectViewDto } from '@10db/contracts';
import { Group, Menu, Text } from '@mantine/core';
import { IconFileImport } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useLinearReads } from '../../../daemon/linear-queries';
import { useImportFromLinear, useLinearSignIns } from '../../../daemon/sign-in-queries';
import { useOpenSession } from '../../sessions/open-session';
import { SettingsSectionKey } from '../../settings/sections';

/**
 * The Board's Import From Linear: with the project's key the list opens; with only the account's MCP sign-in it
 * opens a chat that reads issues for you; with neither the item says Connect and goes to This Project › Linear.
 */
export function ImportFromLinearItem({
  project,
  onOpenList,
}: {
  readonly project: ProjectViewDto;
  readonly onOpenList: () => void;
}) {
  const navigate = useNavigate();
  const reads = useLinearReads(project.id);
  const signIns = useLinearSignIns();
  const chat = useImportFromLinear(project.id);
  const openSession = useOpenSession();

  const keyed = reads.data?.current != null || reads.data?.unavailable === true;
  const row = signIns.data?.rows.find((r) => r.accountId === project.accountId);
  const signedIn = !(row?.via === LinearVia.None && !row.unchecked);

  return (
    <Menu.Item
      leftSection={<IconFileImport size={16} stroke={1.5} />}
      disabled={chat.isPending}
      onClick={() => {
        if (keyed) onOpenList();
        else if (signedIn)
          chat.mutate(undefined, {
            onSuccess: (started) => {
              void openSession(started.id);
            },
          });
        else
          void navigate({
            to: '/settings/$section',
            params: { section: SettingsSectionKey.Linear },
          });
      }}
    >
      <Group justify="space-between" wrap="nowrap" gap="md">
        <span>Import From Linear</span>
        {keyed || signedIn ? null : (
          <Text span size="xs" c="dimmed">
            Connect
          </Text>
        )}
      </Group>
    </Menu.Item>
  );
}
