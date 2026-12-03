import type { ChatId } from '@10db/contracts';
import { Anchor, Group, Text } from '@mantine/core';
import { IconMessages } from '@tabler/icons-react';
import { useOpenChats } from '../../daemon/chat-queries';
import { useOpenSessionNotice } from '../sessions/open-session';
import { useOpenDiscussion } from './report-discussion';

/** "Discussing in “<session>” · Open Session": discussing is not deciding, so the four actions stay. */
export function DiscussingLine({ chatId }: { readonly chatId: ChatId }) {
  const chats = useOpenChats().data;
  const title = chats?.find((chat) => chat.id === chatId)?.title;
  const { open, notice } = useOpenSessionNotice();
  const dock = useOpenDiscussion();
  return (
    <Group gap="xs" wrap="nowrap">
      <IconMessages size={14} stroke={1.5} color="var(--mantine-color-dimmed)" aria-hidden />
      <Text fz={12} c="dimmed" lineClamp={1} style={{ minWidth: 0 }}>
        {title === undefined ? 'Discussing in a session' : `Discussing in “${title}”`}
      </Text>
      <Anchor
        component="button"
        type="button"
        fz={12}
        style={{ flex: 'none' }}
        onClick={() => {
          if (dock === null) open(chatId);
          else dock(chatId, 'finding');
        }}
      >
        {dock === null ? 'Open Session' : 'Open Discussion'}
      </Anchor>
      {notice}
    </Group>
  );
}
