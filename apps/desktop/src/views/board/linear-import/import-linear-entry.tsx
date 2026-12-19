import { LinearVia, type ProjectViewDto } from '@10db/contracts';
import { Group, Menu, Text } from '@mantine/core';
import { IconFileImport } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useNavigate } from '@tanstack/react-router';
import { useLinearReads } from '../../../daemon/linear-queries';
import { useImportFromLinear, useLinearSignIns } from '../../../daemon/sign-in-queries';
import { useOpenSession } from '../../sessions/open-session';
import { SettingsSectionKey } from '../../settings/sections';

/** The projects whose import chat is being made, so a second press makes no second chat. */
const starting = new Set<string>();

const cannotRead = (what: string) => {
  notifications.show({ color: 'red', message: `${what} Try again in a moment.` });
};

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

  const keyedOf = (data: typeof reads.data) => data?.current != null || data?.unavailable === true;
  const signedInOf = (data: typeof signIns.data) => {
    const row = data?.rows.find((r) => r.accountId === project.accountId);
    return !(row?.via === LinearVia.None && !row.unchecked);
  };
  const keyed = keyedOf(reads.data);
  const signedIn = signedInOf(signIns.data);

  // The choice waits for what the project has: a click before the key state loads reads it first. A key needs no
  // sign-in, so the sign-ins are waited for only without one.
  const go = async () => {
    const readsNow = reads.data ?? (await reads.refetch()).data;
    if (readsNow === undefined) {
      cannotRead('This project’s Linear key couldn’t be read.');
      return;
    }
    if (keyedOf(readsNow)) {
      onOpenList();
      return;
    }
    const signInsNow = signIns.data ?? (await signIns.refetch()).data;
    if (signInsNow === undefined) {
      cannotRead('Linear’s sign-in state couldn’t be read.');
      return;
    }
    if (signedInOf(signInsNow)) {
      // The menu closes on the click, so a second press is a new instance: the set is what stops a second chat.
      if (starting.has(project.id)) return;
      starting.add(project.id);
      try {
        // `mutateAsync`: the menu is gone by the time the chat is made, so a callback on the mutation would never run.
        await openSession((await chat.mutateAsync()).id);
      } catch (error) {
        notifications.show({
          color: 'red',
          message: error instanceof Error ? error.message : 'The chat could not be started.',
        });
      } finally {
        starting.delete(project.id);
      }
    } else
      void navigate({
        to: '/settings/$section',
        params: { section: SettingsSectionKey.Linear },
      });
  };

  return (
    <Menu.Item
      leftSection={<IconFileImport size={16} stroke={1.5} />}
      disabled={chat.isPending}
      onClick={() => {
        void go();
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
