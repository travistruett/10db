import type { ShapeFileDto } from '@10db/contracts';

// Files a builder dropped into a session that no message has carried yet. A fresh tab that becomes a chat leaves
// its files here for the chat's tab, which sends them with its next message.

const waiting = new Map<string, readonly ShapeFileDto[]>();

export const attachedFiles = {
  leave: (chatId: string, files: readonly ShapeFileDto[]): void => {
    if (files.length > 0) waiting.set(chatId, files);
  },
  take: (chatId: string): readonly ShapeFileDto[] => {
    const files = waiting.get(chatId) ?? [];
    waiting.delete(chatId);
    return files;
  },
};
