import { MAX_STEP_SUMMARY } from '@10db/contracts';

// A model takes a message that arrives mid-turn as something to think about, and its thinking is not
// shown. So each one is asked for a visible reply, and a turn does not end while one is owed.

/** Told to a session on the builder's chat, where a message may point at text they never saw. */
export const REPLY_RULE =
  'The builder sees your messages, never your thinking. Answer each message of theirs in a visible message, and never point to text you have not written in one.';

/** Follows a message that goes into a running turn. */
const MID_TURN_NOTE =
  'Note from 10db: this arrived while you were working. Reply to it in a visible message before your next tool call; if the answer needs work first, say so, and give the answer in a message before you finish. Your thinking is not shown, so never point to text you have not written in a message.';

/** How much of a message the nudge quotes: enough to tell which one it means. */
const QUOTE_CHARS = 400;

/** A slash command is Claude Code's or Codex's to run, so nothing is added to it and no reply is owed. */
export const owesReply = (text: string): boolean => !text.startsWith('/');

export const withMidTurnNote = (text: string): string => `${text}\n\n${MID_TURN_NOTE}`;

/** What a turn that would end with messages unanswered is told. */
export function replyNudge(texts: readonly string[]): string {
  const quoted = texts.map((text) => {
    const cut = text.length > QUOTE_CHARS ? `${text.slice(0, QUOTE_CHARS)}…` : text;
    return cut.replace(/^/gm, '> ');
  });
  return [
    'Note from 10db: before you finish, reply in a visible message to what arrived while you were working and has no reply yet. Your thinking is not shown, so write the answer out, and never point to text you have not written in a message.',
    ...quoted,
  ].join('\n\n');
}

/** A turn's last message from both sides of the nudge: a review's findings may be in either. */
export const joinReplies = (before: string | undefined, after: string | undefined): string =>
  [before?.trim(), after?.trim()].filter(Boolean).join('\n\n').slice(0, MAX_STEP_SUMMARY);

/** Where a message stands: not yet in front of the model, or what the model did with it there. */
const Standing = {
  /** Not read: one still waiting when the turn ends runs as a turn of its own. */
  Waiting: 'waiting',
  /** A tool round closed behind it, so the model's next reply has it. */
  Due: 'due',
  /** The model is replying with it in front of it. */
  Read: 'read',
  /** It called a tool without saying anything, so the message is still owed an answer. */
  Passed: 'passed',
} as const;
type Standing = (typeof Standing)[keyof typeof Standing];

interface Message {
  readonly text: string;
  standing: Standing;
  /** The reply under way when its tool round closed, as Claude Code tells it. */
  after: string | null;
}

export interface UnansweredMessages {
  /** A message went into a running turn. */
  sent(key: string, text: string): void;
  /** It did not go in after all. */
  forget(key: string): void;
  /** Claude Code: a tool round closed, which is where it reads what was sent. */
  roundClosed(): void;
  /** Claude Code: part of the reply with this id. */
  reply(id: string): void;
  /** Codex: the turn recorded the message. */
  read(key: string): void;
  /** The model wrote a visible message. */
  spoke(): void;
  /** The model called a tool. */
  acted(): void;
  /**
   * The messages read and not answered as the turn would end, each given once. `finalWords` is what the
   * model just wrote, where that is told before the reply itself is.
   */
  takeUnanswered(finalWords?: string): string[];
  clear(): void;
}

export function createUnansweredMessages(): UnansweredMessages {
  const messages = new Map<string, Message>();
  let current: string | null = null;
  return {
    sent(key, text) {
      messages.set(key, { text, standing: Standing.Waiting, after: null });
    },
    forget(key) {
      messages.delete(key);
    },
    roundClosed() {
      for (const message of messages.values()) {
        if (message.standing !== Standing.Waiting && message.standing !== Standing.Due) continue;
        message.standing = Standing.Due;
        message.after = current;
      }
    },
    reply(id) {
      current = id;
      for (const message of messages.values())
        if (message.standing === Standing.Due && message.after !== id)
          message.standing = Standing.Read;
    },
    read(key) {
      const message = messages.get(key);
      if (message?.standing === Standing.Waiting) message.standing = Standing.Read;
    },
    spoke() {
      for (const [key, message] of messages)
        if (message.standing === Standing.Read) messages.delete(key);
    },
    acted() {
      for (const message of messages.values())
        if (message.standing === Standing.Read) message.standing = Standing.Passed;
    },
    takeUnanswered(finalWords) {
      const wrote = (finalWords ?? '').trim() !== '';
      const texts: string[] = [];
      for (const [key, message] of messages) {
        if (message.standing === Standing.Waiting) continue;
        // What the model just wrote answers a message it had not yet acted past.
        if (!wrote || message.standing === Standing.Passed) texts.push(message.text);
        messages.delete(key);
      }
      return texts;
    },
    clear() {
      messages.clear();
    },
  };
}
