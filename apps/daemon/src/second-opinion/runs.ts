import type {
  ConversationId,
  SecondOpinionBody,
  SecondOpinionId,
  SessionId,
} from '@10db/contracts';
import type { ChatRow } from '@10db/db';

/** What runs an asked opinion: the reviewer session on the account the builder picked. */
export interface SecondOpinionRuns {
  /** Starts the reviewer for an opinion that is Running now, or runs it again in its own conversation. */
  start(opinion: SecondOpinionBody, chat: ChatRow): void;
  /** Stops the reviewer's session and ends its run; one that has none is fine. */
  stop(id: SecondOpinionId): Promise<void>;
  /** The opinion a reviewer conversation's session starts for; throws unless a live run holds it. */
  begin(conversationId: ConversationId, sessionId: SessionId): SecondOpinionBody;
  /** Fails what a restart left Running and retires its conversation; nothing is sent again. */
  recover(): Promise<void>;
}
