import { LinearVia, type ChatDto, type ChatId, type ProjectViewDto } from '@10db/contracts';
import { Box, Menu, Text, UnstyledButton } from '@mantine/core';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { useImportFromLinear, useLinearSignIns } from '../../daemon/sign-in-queries';
import { useOpenSession } from './open-session';

/** One quiet, dashed opening on the fresh tab: a title and a line under it. */
export function Starter({
  title,
  line,
  disabled = false,
  ...rest
}: {
  readonly title: string;
  readonly line: string;
  readonly disabled?: boolean;
} & Omit<ComponentPropsWithoutRef<'button'>, 'title'>) {
  return (
    <UnstyledButton
      {...rest}
      disabled={disabled}
      p="sm"
      style={{
        border: '1px dashed var(--mantine-color-dark-4)',
        borderRadius: 'var(--mantine-radius-md)',
        opacity: disabled ? 0.6 : 1,
        textAlign: 'left',
        width: '100%',
      }}
    >
      <Text size="sm" fw={600}>
        {title}
      </Text>
      <Text size="xs" c="dimmed">
        {line}
      </Text>
    </UnstyledButton>
  );
}

/** The row of starters under the composer. */
export function StarterRow({ children }: { readonly children: ReactNode }) {
  return (
    <Box
      mt="md"
      style={{
        display: 'grid',
        // Three across where each still reads as a card, stacked where it would not.
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
        gap: 10,
      }}
    >
      {children}
    </Box>
  );
}

/** Imports a Linear issue or project into a new session; hidden when the project's account cannot reach Linear. */
export function PlanFromLinear({ project }: { readonly project: ProjectViewDto }) {
  const signIns = useLinearSignIns();
  const start = useImportFromLinear(project.id);
  const open = useOpenSession();
  const row = signIns.data?.rows.find((r) => r.accountId === project.accountId);
  // Only a definite none hides it; a maybe goes ahead.
  if (row?.via === LinearVia.None && !row.unchecked) return null;
  return (
    <Starter
      title="Plan from Linear"
      line={start.isError ? start.error.message : 'Bring in an issue or project and plan its work.'}
      disabled={start.isPending}
      onClick={() => {
        start.mutate(undefined, {
          onSuccess: (chat) => {
            void open(chat.id);
          },
        });
      }}
    />
  );
}

/** Sessions whose plan has work waiting for Accept, newest first; picking one opens it. */
export function PickUpPlan({
  chats,
  projects,
  onPick,
}: {
  readonly chats: readonly ChatDto[];
  readonly projects: readonly ProjectViewDto[];
  readonly onPick: (chatId: ChatId) => void;
}) {
  const waiting = chats
    .filter((chat) => chat.planWaiting > 0)
    .toSorted((a, b) =>
      (b.lastActivityAt ?? b.createdAt).localeCompare(a.lastActivityAt ?? a.createdAt),
    );
  if (waiting.length === 0) return null;
  return (
    <Menu position="bottom-start" width={320}>
      <Menu.Target>
        <Starter
          title="Pick Up a Plan"
          line={`${String(waiting.length)} ${waiting.length === 1 ? 'session has' : 'sessions have'} work you haven't accepted.`}
        />
      </Menu.Target>
      <Menu.Dropdown>
        {waiting.map((chat) => (
          <Menu.Item
            key={chat.id}
            onClick={() => {
              onPick(chat.id);
            }}
          >
            <Text size="sm" truncate>
              {chat.title}
            </Text>
            <Text size="xs" c="dimmed">
              {projects.find((p) => p.id === chat.projectId)?.name ?? ''}
            </Text>
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
