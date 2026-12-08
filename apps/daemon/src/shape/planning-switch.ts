import type { ChatId } from '@10db/contracts';

// The builder's Planning switch for a chat with a plan. Off keeps the agent from drafting; it is kept in memory,
// so a restart turns a chat with a plan back on, and the chat's `planning` field is read from here, so the
// screen always shows what the daemon enforces.

const off = new Set<ChatId>();

export const planningSwitch = {
  isOff: (chatId: ChatId): boolean => off.has(chatId),
  /** Sets the switch; answers whether it changed. */
  set: (chatId: ChatId, on: boolean): boolean => {
    if (off.has(chatId) === !on) return false;
    if (on) off.delete(chatId);
    else off.add(chatId);
    return true;
  },
};
