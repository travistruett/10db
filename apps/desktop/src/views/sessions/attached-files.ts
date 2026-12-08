import type { ShapeFileDto } from '@10db/contracts';

// Files a builder dropped into a session that no message has carried yet. A fresh tab that becomes a chat before
// its first send (an `@`) leaves its files here for the chat's tab.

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

/** The lines that tell the agent where each attached file can be read; empty when none is attached. */
export function attachedNote(files: readonly ShapeFileDto[]): string {
  if (files.length === 0) return '';
  return `\n\nAttached files:\n${files.map((file) => `- ${file.storedPath}`).join('\n')}`;
}
