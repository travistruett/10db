import type { ConversationId, SessionId } from '@10db/contracts';
import type { ReadRequest, WaitObserver } from '../inbox';
import type { LaneBrowserSession } from '../lane-browser';
import type { ToolImages } from '../mcp';

// A chat's session that is open now, as its tools need it: a card a tool raises is told to the
// engine through the session's observer, so the tab says it waits, and goes when the session ends.

export interface ChatLive {
  readonly sessionId: SessionId;
  readonly observer: WaitObserver;
  /** Aborts when the session ends. */
  readonly signal: AbortSignal;
  /**
   * The planning rules a session that started with no plan is owed once it has one, while they are owed:
   * `peek` reads them, `take` reads them and owes them no longer. Null for a session that started with its
   * plan, which holds the rules in its system prompt (a resumed Codex thread's developer instructions).
   */
  readonly planRules: { peek(): string | null; take(): string | null } | null;
  /**
   * Whether this session runs no subagents: every call it makes is the main session's, so it reports no
   * finding (10db starts its Plan reviewers as sessions of their own).
   */
  readonly noSubagents: () => boolean;
  /**
   * Hands the session the pictures a tool answered, as a message into its open turn. Present only for an
   * agent that drops the image blocks of a tool result.
   */
  readonly showImages?: (images: ToolImages) => void;
  /** How the session asks the builder to read a folder outside its checkout; absent with no sandbox. */
  readonly readRequest?: ReadRequest;
  /** What the session lends its browser; absent with no sandbox, unless Full access is on. */
  readonly browser?: LaneBrowserSession;
  /** The sentence each browser tool answers when the session has no browser to lend. */
  readonly noBrowser?: string;
}

export interface ChatLiveSessions {
  open(conversationId: ConversationId, live: ChatLive): void;
  /** Forgets the session, unless a later one of the conversation took its place. */
  end(conversationId: ConversationId, sessionId: SessionId): void;
  /** The conversation's open session, whoever it is. */
  current(conversationId: ConversationId): ChatLive | null;
  /** The conversation's open session, when it is this one. */
  get(conversationId: ConversationId, sessionId: SessionId): ChatLive | null;
}

export function createChatLiveSessions(): ChatLiveSessions {
  const open = new Map<ConversationId, ChatLive>();
  return {
    open(conversationId, live) {
      open.set(conversationId, live);
    },
    end(conversationId, sessionId) {
      if (open.get(conversationId)?.sessionId === sessionId) open.delete(conversationId);
    },
    current: (conversationId) => open.get(conversationId) ?? null,
    get(conversationId, sessionId) {
      const live = open.get(conversationId);
      return live?.sessionId === sessionId ? live : null;
    },
  };
}
