import type { AccountId, Provider } from '@10db/contracts';

// How a conversation's next session begins: on its own agent session, as a copy of another conversation's,
// from a digest of what was said, or with nothing behind it.

/** The account and harness an agent session runs on: it can be resumed or copied only there. */
export interface Pair {
  readonly accountId: AccountId;
  readonly harness: Provider;
}

/** An agent session on record; `ran` is null where no row says what it ran on, which is taken as here. */
export interface AgentThread {
  readonly id: string;
  readonly ran: Pair | null;
}

export interface StartFacts {
  /** What the session about to start runs on. */
  readonly on: Pair;
  /** The conversation's own agent session. */
  readonly own: AgentThread | null;
  /**
   * Whether the owner lets the own session be resumed, which what it would carry can rule out. Asked only of one
   * that could be, since the owner tells the builder when it says no.
   */
  readonly keepsOwn: () => boolean;
  /** The agent has spoken in the conversation, so a session without its history lacks what it said. */
  readonly spoke: boolean;
  /** The conversation this one begins from, or null for one that begins on its own. */
  readonly source: {
    readonly thread: AgentThread | null;
    /** An earlier start was given it: what is behind this conversation is a digest from then on. */
    readonly taken: boolean;
    /** Whether a copy carries no more pictures than this session's account and model take. */
    readonly fits: boolean;
    /** A copy was tried and could not start. */
    readonly failed: boolean;
  } | null;
}

export type StartFrom =
  | { readonly kind: 'resume'; readonly id: string }
  | { readonly kind: 'copy'; readonly id: string }
  | { readonly kind: 'digest' }
  | { readonly kind: 'nothing' };

const runsHere = (thread: AgentThread, on: Pair): boolean =>
  thread.ran === null ||
  (thread.ran.accountId === on.accountId && thread.ran.harness === on.harness);

export function startFrom({ on, own, keepsOwn, spoke, source }: StartFacts): StartFrom {
  if (own !== null && runsHere(own, on) && keepsOwn()) return { kind: 'resume', id: own.id };
  if (
    own === null &&
    !spoke &&
    source !== null &&
    !source.taken &&
    source.fits &&
    !source.failed &&
    source.thread !== null &&
    runsHere(source.thread, on)
  )
    return { kind: 'copy', id: source.thread.id };
  return spoke || source !== null ? { kind: 'digest' } : { kind: 'nothing' };
}
