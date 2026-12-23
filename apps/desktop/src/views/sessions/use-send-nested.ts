import { NestedKnows, type ChatDto, type ShapeFileDto } from '@10db/contracts';
import { afterFailedSend, type Draft } from '../../conversation/drafts';
import { useCreateChat } from '../../daemon/chat-queries';
import { useSendConversationMessage } from '../../daemon/conversation-queries';
import { useReadChatFiles, useRemoveChatFile } from '../../daemon/shape-queries';
import { attachedFiles } from './attached-files';
import { draftKey, sessionDrafts } from './session-drafts';

/** The nested session's own copies of its parent's `files`, by the parent's, each taken once. */
function copiesOf(
  files: readonly ShapeFileDto[],
  stored: readonly ShapeFileDto[],
): ReadonlyMap<ShapeFileDto, ShapeFileDto> {
  // Newest first: a file waiting to be sent was dropped after any other of its name.
  const left = stored.toReversed();
  const copies = new Map<ShapeFileDto, ShapeFileDto>();
  for (const file of files) {
    const at = left.findIndex((copy) => copy.name === file.name && copy.size === file.size);
    const [copy] = at === -1 ? [] : left.splice(at, 1);
    if (copy !== undefined) copies.set(file, copy);
  }
  return copies;
}

/**
 * Sends a message to a new session nested in `chat`, which starts with a copy of its conversation, and leaves the
 * builder where they are. The files waiting beside the composer go with it. Rejects when no session was made;
 * when one was and the message or a file did not go, the answer says where it waits.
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
      let copies: ReadonlyMap<ShapeFileDto, ShapeFileDto> = new Map();
      try {
        if (files.length > 0) copies = copiesOf(files, await readFiles(made.id));
        await send.mutateAsync({
          conversationId: made.conversationId,
          text: draft.text,
          mentions: draft.mentions,
          pictures: draft.pictures,
          fileIds: [...copies.values()].map((file) => file.id),
        });
      } catch (error) {
        const key = draftKey.chat(made.id);
        sessionDrafts.set(key, afterFailedSend(sessionDrafts.get(key), draft));
        attachedFiles.change(made.id, (now) => [...copies.values(), ...now]);
        failure = `The nested session is made, but your message waits in its composer: ${error instanceof Error ? error.message : String(error)}`;
      }
      // A file whose copy was not read back stays beside the parent's composer, so it is never beside neither.
      const kept = files.filter((file) => !copies.has(file));
      if (kept.length > 0) {
        attachedFiles.change(chat.id, (now) => [...kept, ...now]);
        failure = `${(failure ?? 'The nested session has your message').replace(/\.$/, '')}. Not copied, so still here: ${kept.map((file) => file.name).join(', ')}.`;
      }
      await Promise.allSettled(
        [...copies.keys()].map((file) =>
          removeFile.mutateAsync({ chatId: chat.id, fileId: file.id }),
        ),
      );
    });
    return failure;
  };
}
