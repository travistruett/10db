import type { CheckpointKind, HandoffCause, KeepAnswer, SessionId } from '@10db/contracts';
import type { ReadRequest, WaitObserver } from '../inbox';
import type { LaneBrowserSession } from '../lane-browser';
import type { ToolImages } from '../mcp';
import type { AwayLane } from '../trust';

export interface LiveSession {
  readonly signal: AbortSignal;
  readonly observer: WaitObserver;
  /** A tool's answer told the session to hand off, so a handoff it writes is one 10db asked for. */
  askedToHandOff(): void;
  /**
   * A claim was refused because the run's branch conflicts with its base: when the session ends, the
   * run is sent to its merge step in its own copy.
   */
  askedToMerge(): void;
  /** The session was told to hand off to give way in a claim deadlock: it has `YIELD_HANDOFF_MS` to end its turn. */
  askedToGiveWay(): void;
  /** Why the session's handoff is being written: what asked for it, or that nothing did. */
  handoffCause(): HandoffCause;
  /** The session committed, or recorded its plan: a place a banded session may hand off at. */
  checkpoint(kind: CheckpointKind): void;
  /** The session's handoff was recorded, so its band asks nothing more. */
  handoffWritten(): void;
  /** The answer to the session's keep_context. */
  keepContext(reason: string): KeepAnswer;
  /**
   * Hands the session the pictures a tool answered, as a message. Present only for an agent that drops
   * the image blocks of a tool result.
   */
  readonly showImages?: (images: ToolImages) => void;
  /** Present for a lane nobody watches: its questions are answered at once and kept. */
  readonly away?: AwayLane;
  /** A lane session's sandbox as its browser reads it; absent for a session with no lane sandbox. */
  readonly browser?: LaneBrowserSession;
  /** How the session asks the builder to read a folder outside its copy; absent with no lane sandbox. */
  readonly readRequest?: ReadRequest;
}

/**
 * Sessions with a running adapter handle; MCP tools look up their wait observer and abort signal here,
 * and tell the runner when an answer asked the session to hand off.
 */
export interface LiveSessions {
  register(id: SessionId, session: LiveSession): void;
  unregister(id: SessionId): void;
  get(id: SessionId): LiveSession | undefined;
}

export function createLiveSessions(): LiveSessions {
  const sessions = new Map<SessionId, LiveSession>();
  return {
    register: (id, session) => {
      sessions.set(id, session);
    },
    unregister: (id) => {
      sessions.delete(id);
    },
    get: (id) => sessions.get(id),
  };
}
