import { TerminalApp, type ChatDto, type ConversationDto } from '@10db/contracts';
import { Box } from '@mantine/core';
import type { ReactNode } from 'react';
import { useSessionsSettings } from '../../daemon/sessions-settings-queries';
import { useOpenTakeover, useTakeoverPreview } from '../../daemon/takeover-queries';
import { useRemoteHost } from '../../hosts/remote-host';
import { TerminalPopover } from './terminal-popover';

export interface OpenInTerminalProps {
  readonly chat: ChatDto;
  readonly conversation: ConversationDto;
  /** The project's folder, named in the popover. */
  readonly path: string;
  readonly opened: boolean;
  readonly onClose: () => void;
  /** The command, when the clipboard refused it: the banner then shows it to copy by hand. */
  readonly onUncopied: (line: string) => void;
  /** The menu its item is in, which the popover hangs from. */
  readonly children: ReactNode;
}

/** Writes `line` to the clipboard; when that is refused, `onUncopied` gets it to show. */
function copyOrShow(line: string, onUncopied: (line: string) => void): void {
  try {
    navigator.clipboard.writeText(line).catch(() => {
      onUncopied(line);
    });
  } catch {
    // No clipboard at all, or one that throws at once.
    onUncopied(line);
  }
}

/**
 * Open in Terminal, from the title row's ⋯ (sessions UI spec §10.1): its popover reads what would stop it when it
 * opens, and confirming opens the chat in the app Settings › Sessions names. With Copy the Command the
 * command goes to the clipboard, and the banner offers it again. A window showing another Mac only copies
 * the command, to run in a terminal on that Mac; its daemon opens no app for a paired device either.
 */
export function OpenInTerminal({
  chat,
  conversation,
  path,
  opened,
  onClose,
  onUncopied,
  children,
}: OpenInTerminalProps) {
  const settings = useSessionsSettings();
  const preview = useTakeoverPreview(chat.conversationId, opened);
  const open = useOpenTakeover();
  const host = useRemoteHost();
  const app =
    host === null ? (settings.data?.terminalApp ?? TerminalApp.Terminal) : TerminalApp.Copy;
  const close = (): void => {
    open.reset();
    onClose();
  };
  return (
    <TerminalPopover
      opened={opened}
      onClose={close}
      app={app}
      host={host?.name ?? null}
      label={conversation.capabilities.label}
      path={path}
      // An answer read before the popover opened again is not this one's.
      refusal={preview.isFetching || preview.data === undefined ? undefined : preview.data.refusal}
      notes={preview.data?.notes ?? []}
      pending={open.isPending}
      error={open.error?.message ?? (preview.isError ? preview.error.message : null)}
      onConfirm={() => {
        open.mutate(chat.conversationId, {
          onSuccess: (taken) => {
            const { line } = taken;
            if (line !== null) copyOrShow(line, onUncopied);
            close();
          },
        });
      }}
    >
      <Box display="inline-flex">{children}</Box>
    </TerminalPopover>
  );
}
