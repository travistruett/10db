import type {
  AgentCapabilitiesDto,
  BackgroundTaskDto,
  AccountId,
  ConversationState,
  ConversationFileId,
  ConversationItemId,
  Effort,
  SessionId,
} from '@10db/contracts';
import type { ConversationItemRow, ConversationRow, WriteContext } from '@10db/db';
import type { WaitObserver } from '../inbox';
import type {
  ConversationReadSpec,
  ExploreSessionSpec,
  SessionHandle,
  ShapeImage,
  StartStep,
} from '../sessions';
import type { PictureLimits } from './picture-limits';

// Sessions spec §6.1: what an explore conversation's owner (Plan, and a chat once chats run) gives the
// engine. The engine owns the session's lifecycle; the owner says what a session is and what a turn
// starter reads as.

/** What one queued turn starter sends. `sent` runs in the write that marks it pushed. */
export interface Outgoing {
  readonly text: string;
  readonly images: readonly ShapeImage[];
  readonly blocks: readonly ConversationFileId[];
  sent(ctx: WriteContext): void;
}

/** What the engine has made of a start before the owner builds its session. */
export interface ExploreStart {
  readonly sessionId: SessionId;
  readonly mcpToken: string;
  /** The agent session to resume; null for a fresh one. */
  readonly resume: string | null;
  /** `resume` is another conversation's agent session (`copySource`), which this one starts as a copy of. */
  readonly copy: boolean;
  /** The digest a fresh session that follows the agent's speech is told, stored as an item. */
  readonly digest: string | null;
  /** The turn starters the session's first message carries. */
  readonly first: Outgoing;
  /** Told when a card the session waits on is raised and settled. */
  readonly observer: WaitObserver;
  /** Told as each step of the owner's preparation finishes. */
  readonly onStartStep?: (step: StartStep) => void;
}

/** The owner's session, ready to open, and what it was prepared with. */
export interface ExploreLaunch {
  readonly spec: ExploreSessionSpec;
  readonly limits: PictureLimits;
  /** When the credentials its servers were given expire (ISO), or null. */
  readonly expiresAt: string | null;
  readonly accountId: AccountId;
  /** The model by its own id, for a refusal to mark. */
  readonly model: string;
  /**
   * Whether the session can write Your folder, as `turnStarting` answered for the turn that opened it; false
   * where absent. A warm session whose answer differs from the next turn's is closed first.
   */
  readonly writes?: boolean;
  /** Whether the session was opened with Full access; false where absent. */
  readonly fullAccess?: boolean;
  /** Whether the session's sandbox lets a command listen on this Mac; absent where it has no sandbox. */
  readonly localhost?: boolean;
  /** The project's notes folder the session was opened to write, or null for none; absent where Full access writes anywhere. */
  readonly notesFolder?: string | null;
  /**
   * Whether the session was opened with a raised compaction window (`spec.contextWindow`), so its readings are shares
   * of that window; absent where the agent can't raise it.
   */
  readonly raisedWindow?: boolean;
  /** Ends what the session was prepared with; runs once, however often it is called. */
  release(): Promise<void>;
  /** Watches what runs under the agent's process, whose pid its start reports. */
  track(pid: number): void;
  /** Hands the owner the session's handle once it is open, for what the owner sends it on its own. */
  opened?(handle: SessionHandle): void;
  /** Told the session's usage so far as each model call raises it, for an owner that caps a session's spend. */
  usage?(usage: ExploreUsage): void;
}

/** A session's usage so far, its totals since it opened. */
export interface ExploreUsage {
  readonly calls: number;
  readonly uncachedInputTokens: number;
  readonly cacheWriteTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
}

/** How a turn ended, and the turn starters it was begun with. */
export interface TurnEnd {
  readonly how: 'complete' | 'failed' | 'stopped' | 'ended';
  readonly starters: readonly ConversationItemId[];
}

/**
 * A model the conversation can run on: its id, its display name, what the account launches it as, and
 * the effort it runs at.
 */
export interface ExploreModel {
  readonly model: string;
  readonly label: string;
  readonly launchId: string;
  readonly effort: Effort;
}

/** How a first start was given its source: its agent session copied, what was said as a digest, or nothing said yet. */
export const CopiedAs = { Copy: 'copy', Digest: 'digest', Nothing: 'nothing' } as const;
export type CopiedAs = (typeof CopiedAs)[keyof typeof CopiedAs];

/** The conversation another begins from: what it knew up to then is behind the other's first message. */
export interface CopySource {
  readonly conversation: ConversationRow;
  /** An earlier start was given it, so it is not taken again. */
  readonly taken: boolean;
  /** Whether a copy of its agent session carries no more pictures than the next session takes. */
  readonly fits: boolean;
}

export interface ExploreOwnerHooks {
  spec(conv: ConversationRow, start: ExploreStart): Promise<ExploreLaunch>;
  digest(conv: ConversationRow): string;
  outgoing(
    conv: ConversationRow,
    item: ConversationItemRow,
    session: {
      readonly fresh: boolean;
      readonly digest: string | null;
      readonly limits: PictureLimits;
      /** Pictures the starters ahead of this one send in the same message, which `limits.maxPictures` counts. */
      readonly picturesAhead: number;
      /** Their bytes, which the same request holds against `messageMaxBytes` and `inlineMaxBytes`. */
      readonly bytesAhead: number;
    },
  ): Outgoing;
  onTurnEnded(conv: ConversationRow, end: TurnEnd): Promise<void>;
  /**
   * Told the background jobs that ended before they finished: those a closing session still ran, and the
   * subagents a stop of 10db's own ended with their turn. `byBuilder` where the builder's Stop closed the session.
   */
  onBackgroundStopped?(
    conv: ConversationRow,
    tasks: readonly BackgroundTaskDto[],
    byBuilder: boolean,
  ): void;
  /**
   * What reading the agent's own conversation back needs after a restart; absent for an owner
   * whose agent keeps no conversation to read (Claude Code's).
   */
  readBackSpec?(
    conv: ConversationRow,
  ): Promise<Pick<ConversationReadSpec, 'account' | 'env' | 'cwd'>>;
  /** The model a pick runs on (null: the role's), for a warm session's switch and the change's notice. */
  describeModel(conv: ConversationRow, model: string | null): ExploreModel;
  /**
   * The account the conversation's next session runs on, when it is another of the builder's than the project's
   * own: the session's row, its limit and its agent's capabilities are that account's. The project's where
   * absent or null.
   */
  account?(conv: ConversationRow): AccountId | null;
  /**
   * Whether the conversation's next session is 10db's own work, which the account's daily ceiling holds and
   * counts; false where absent (the builder started it).
   */
  selfStarted?(conv: ConversationRow): boolean;
  /**
   * The share of its context past which the conversation continues in a fresh session; null while no limit holds.
   * Asked at every turn's end and every view, with what the agent it runs on now can do.
   */
  freshAtContextPct(conv: ConversationRow, capabilities: AgentCapabilitiesDto): number | null;
  /**
   * What asks the session for the note a fresh one starts from, and what the builder reads in the thread for it.
   * Where absent, a session past its limit is closed with no note and the next starts from the digest.
   */
  handoff?(conv: ConversationRow): { readonly text: string; readonly shown: string };
  /**
   * The picture limits the conversation's next session runs under, for the first message it is sent
   * before its launch is known; the account kind's own where absent.
   */
  limits?(conv: ConversationRow): PictureLimits;
  /**
   * Whether the next start may resume the agent session it would; false starts it fresh, from the
   * digest. Asked only when there is one to resume; resumed where absent.
   */
  keepsResume?(conv: ConversationRow): boolean;
  /**
   * The conversation this one begins from; null, or absent, for one that begins on its own. Its first start
   * copies that conversation's agent session where both run on one account and harness. Where it can't, and in
   * every later start with nothing to resume, `digest` holds what was said there.
   */
  copySource?(conv: ConversationRow): CopySource | null;
  /**
   * Told what the first start was given, the source's items up to `seq` and how, in the write that records the
   * agent session it began.
   */
  copied?(
    ctx: WriteContext,
    conv: ConversationRow,
    given: { readonly seq: number; readonly as: CopiedAs },
  ): void;
  /**
   * Asked just before the engine reduces a builder message from a state outside a turn, when a starter waits
   * and no update hold parks it: the owner takes what the turn needs and says whether the turn writes. Not
   * every such reduce begins a turn, so `onState` releases what this took.
   */
  turnStarting?(conv: ConversationRow): { readonly writes: boolean };
  /**
   * Told just before a warm session's own turn begins: the agent woke itself when work it had left running
   * ended. The owner takes what the turn needs, and `onState` gives it back as for any turn.
   */
  turnWoke?(conv: ConversationRow): void;
  /**
   * Whether the idle session stays open for the work it left running; it closes as any idle one does where absent.
   * Asked only while its agent reports such work, with how long the session has been idle.
   */
  keepsOpen?(
    conv: ConversationRow,
    work: { readonly tasks: readonly BackgroundTaskDto[]; readonly idleForMs: number },
  ): boolean;
  /**
   * Why a session opened with `launch` no longer fits the conversation (a choice made during its turn, such as
   * Full access, or a project setting its sandbox was built on), or null while it does. Asked before a turn is pushed
   * to a warm session; a session that no longer fits is closed, and the turn opens another that resumes the same
   * agent session.
   */
  launchStale?(conv: ConversationRow, launch: ExploreLaunch): string | null;
  /**
   * The Full access the conversation's starting turn was given, or null outside a turn. Read where no session is
   * open yet to say what the turn runs with.
   */
  turnAccess?(conv: ConversationRow): boolean | null;
  /**
   * Whether the conversation's next turn has Full access; it has none where absent. What agents wrote leaves the
   * queue of one that does.
   */
  fullAccess?(conv: ConversationRow): boolean;
  /**
   * Told after every reduce, a transition or not. Outside a turn (`starting`, `running`, `waiting_card` and
   * `stopping`) the owner gives back what `turnStarting` took.
   */
  onState?(conv: ConversationRow, state: ConversationState): void;
  /** Told when a starter begins and ends waiting on a hold, for a view that says so. */
  onParked?(conv: ConversationRow, parked: boolean): void;
}
