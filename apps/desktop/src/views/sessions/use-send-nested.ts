import { NestedKnows, type ChatDto, type ShapeFileDto } from '@10db/contracts';
import type { Draft } from '../../conversation/drafts';
import { useCreateChat } from '../../daemon/chat-queries';
import { useSendConversationMessage } from '../../daemon/conversation-queries';
import { useReadChatFiles, useRemoveChatFile } from '../../daemon/shape-queries';
import { attachedFiles } from './attached-files';
import { draftKey, sessionDrafts } from './session-drafts';

/** The nested session's own copies of its parent's `files`, each taken once. */
function copiesOf(
  files: readonly ShapeFileDto[],
  stored: readonly ShapeFileDto[],
): readonly ShapeFileDto[] {
  // Newest first: a file waiting to be sent was dropped after any other of its name.
  const left = stored.toReversed();
  return files.flatMap((file) => {
    const at = left.findIndex((copy) => copy.name === file.name && copy.size === file.size);
    return at === -1 ? [] : left.splice(at, 1);
  });
}

/**
 * Sends a message to a new session nested in `chat`, which starts with a copy of its conversation, and leaves the
 * builder where they are. The files waiting beside the composer go with it. Rejects when no session was made;
 * when one was and the message did not go, the message waits in its composer and the answer says so.
 */
export function useSendNested(chat: ChatDto): (draft: Draft) => Promise<string | null> {
  const create = useCreateChat();
  const send = useSendConversationMessage();
  const readFiles = useReadChatFiles();
  const removeFile = useRemoveChatFile();
  return async (draft) => {
    let failure: string | null = null;
    await attachedFiles.sendWith(chat.id, async (files) => {
      const made = await create.mutateAsync({
        projectId: chat.projectId,
        model: null,
        tabPosition: chat.tabPosition ?? 0,
        parent: { chatId: chat.id, knows: NestedKnows.Conversation },
      });
      let copies: readonly ShapeFileDto[] = [];
      try {
        if (files.length > 0) copies = copiesOf(files, await readFiles(made.id));
        await send.mutateAsync({
          conversationId: made.conversationId,
          text: draft.text,
          mentions: draft.mentions,
          pictures: draft.pictures,
          fileIds: copies.map((file) => file.id),
        });
      } catch (error) {
        sessionDrafts.set(draftKey.chat(made.id), draft);
        attachedFiles.change(made.id, () => copies);
        failure = `The nested session is made, but your message waits in its composer: ${error instanceof Error ? error.message : String(error)}`;
      }
      // A file whose copy was not read back stays beside the parent's composer, so it is never beside neither.
      if (copies.length < files.length) {
        attachedFiles.change(chat.id, (now) => [...files, ...now]);
        return;
      }
      await Promise.allSettled(
        files.map((file) => removeFile.mutateAsync({ chatId: chat.id, fileId: file.id })),
      );
    });
    return failure;
  };
}
