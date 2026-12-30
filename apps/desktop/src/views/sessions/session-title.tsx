import { CHAT_RENAME_MAX, type ChatDto, type ConversationDto } from '@10db/contracts';
import { ActionIcon, Box, Menu, TextInput } from '@mantine/core';
import { IconDots } from '@tabler/icons-react';
import { useRef, useState, type ReactNode } from 'react';
import { OWNS_ESCAPE_ATTRIBUTE } from '../../conversation/escape';
import { usePatchChat } from '../../daemon/chat-queries';
import { TitleRow } from '../../shell/title-row';
import { canOpenTerminal } from './can-open-terminal';
import { HeaderRefusal } from './full-access';
import { OpenInTerminal } from './open-in-terminal';
import { openOriginLabel, useOpenOrigin } from './origin';
import { ParentLink } from './parent-link';
import { SessionMenuItems, type SessionActions } from './session-menu';

export interface SessionTitleProps {
  readonly chat: ChatDto;
  readonly conversation: ConversationDto;
  /** The title as the session switcher: the title and its chevron, one button that opens the session menu. */
  readonly switcherFor: (label: string) => ReactNode;
  /** The project's folder; null once the project was removed from 10db. */
  readonly projectPath: string | null;
  /** What the menus do; Rename edits the title in place and the terminal opens its popover. */
  readonly actions: Omit<SessionActions, 'onRename' | 'onOpenInTerminal'>;
  /** The builder asked to rename from the panel. */
  readonly renaming?: boolean;
  readonly onRenamed?: () => void;
  /** The builder asked to open the session in a terminal from the panel. */
  readonly openingTerminal?: boolean;
  readonly onTerminalAsked?: () => void;
  /** The clipboard refused the open's command; the banner shows it. */
  readonly onTerminalUncopied?: (line: string) => void;
}

/** The title, edited in place: Enter saves through `usePatchChat`, Esc puts the old one back. */
function TitleEditor({
  chat,
  onDone,
  onFailed,
}: {
  readonly chat: ChatDto;
  readonly onDone: () => void;
  readonly onFailed: (message: string) => void;
}) {
  const patch = usePatchChat();
  // Mounted each time a rename starts, so the field opens on the title as it is now.
  const [draft, setDraft] = useState(chat.title);
  const finished = useRef(false);
  const save = (): void => {
    if (finished.current) return;
    finished.current = true;
    const title = draft.trim();
    // Awaited, not a mutate callback: the field is gone by the time the daemon answers.
    if (title !== '' && title !== chat.title)
      patch.mutateAsync({ chatId: chat.id, title }).catch((error: unknown) => {
        onFailed(error instanceof Error ? error.message : String(error));
      });
    onDone();
  };
  return (
    <Box {...{ [OWNS_ESCAPE_ATTRIBUTE]: '' }}>
      <TextInput
        size="xs"
        aria-label="Session name"
        maxLength={CHAT_RENAME_MAX}
        value={draft}
        ref={(field) => {
          // The field opens for typing: renaming starts with the cursor in it.
          field?.focus();
        }}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
        }}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            save();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            finished.current = true;
            onDone();
          }
        }}
      />
    </Box>
  );
}

/**
 * A session's title row (sessions spec §6.5): the title as the switcher, and ⋯. What the builder acts on while the
 * session works is by the composer: its access and context in the composer's bar, its change and the next git step
 * in the strip under it (`session-strip.tsx`).
 */
export function SessionTitle({
  chat,
  conversation,
  switcherFor,
  projectPath,
  actions,
  renaming = false,
  onRenamed,
  openingTerminal = false,
  onTerminalAsked,
  onTerminalUncopied,
}: SessionTitleProps) {
  const [typing, setEditing] = useState(false);
  const [askedHere, setAskedHere] = useState(false);
  // Why a rename was refused.
  const [refusal, setRefusal] = useState<string | null>(null);
  const editing = typing || renaming;
  const openOrigin = useOpenOrigin();
  const { from } = chat;
  // Only a session the agent can take to a terminal, and not one in it already or sealed.
  const offersTerminal = projectPath !== null && canOpenTerminal(conversation);
  const terminalOpen = offersTerminal && (askedHere || openingTerminal);
  const closeTerminal = (): void => {
    setAskedHere(false);
    onTerminalAsked?.();
  };
  const menu = (
    <Menu
      position="bottom-end"
      withinPortal
      // The terminal question hangs from the same button, so the menu takes its place.
      onOpen={closeTerminal}
    >
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" aria-label="More session actions">
          <IconDots size={16} stroke={1.5} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <SessionMenuItems
          actions={{
            ...actions,
            onRename: () => {
              setEditing(true);
            },
            ...(from === null
              ? {}
              : {
                  origin: {
                    label: openOriginLabel(from),
                    onOpen: () => {
                      openOrigin(from, chat.projectId);
                    },
                  },
                }),
            ...(offersTerminal
              ? {
                  onOpenInTerminal: () => {
                    setAskedHere(true);
                  },
                }
              : {}),
          }}
        />
      </Menu.Dropdown>
    </Menu>
  );
  return (
    <TitleRow
      title={
        <>
          {chat.parent === null ? null : (
            <ParentLink chatId={chat.parent.chatId} title={chat.parent.title} />
          )}
          {editing ? (
            <TitleEditor
              chat={chat}
              onFailed={setRefusal}
              onDone={() => {
                setEditing(false);
                onRenamed?.();
              }}
            />
          ) : (
            switcherFor(chat.title)
          )}
        </>
      }
      actions={
        <>
          <HeaderRefusal
            message={refusal}
            onClose={() => {
              setRefusal(null);
            }}
          />
          {projectPath !== null && offersTerminal ? (
            <OpenInTerminal
              chat={chat}
              conversation={conversation}
              path={projectPath}
              opened={terminalOpen}
              onClose={closeTerminal}
              onUncopied={(line) => onTerminalUncopied?.(line)}
            >
              {menu}
            </OpenInTerminal>
          ) : (
            menu
          )}
        </>
      }
    />
  );
}
