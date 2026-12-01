import {
  FolderAsker,
  FolderHolderKind,
  FolderOutcome,
  type FolderHolderDto,
} from '@10db/contracts';

type Row = Record<FolderAsker, FolderOutcome>;

/**
 * What each holder does to each asker (sessions spec §7.3). Attended holders (a chat's turn, a takeover) share
 * with each other; only 10db's own writers exclude a chat, and a chat excludes them in turn.
 */
// A lane does not exclude 10db's git work here: the callers keep today's check for it
// (`lanesInProjectCheckout`), and a batch's own row must never block its cut or switch back.
const TABLE: Record<FolderHolderKind, Row> = {
  [FolderHolderKind.Lane]: {
    [FolderAsker.LaneStart]: FolderOutcome.Shares,
    [FolderAsker.GitWork]: FolderOutcome.Shares,
    [FolderAsker.ChatTurn]: FolderOutcome.ReadsOrWaits,
    [FolderAsker.Takeover]: FolderOutcome.Refused,
  },
  [FolderHolderKind.GitWork]: {
    [FolderAsker.LaneStart]: FolderOutcome.Waits,
    [FolderAsker.GitWork]: FolderOutcome.Waits,
    [FolderAsker.ChatTurn]: FolderOutcome.ReadsOrWaits,
    [FolderAsker.Takeover]: FolderOutcome.Refused,
  },
  [FolderHolderKind.ChatTurn]: {
    [FolderAsker.LaneStart]: FolderOutcome.Waits,
    [FolderAsker.GitWork]: FolderOutcome.Waits,
    [FolderAsker.ChatTurn]: FolderOutcome.Shares,
    [FolderAsker.Takeover]: FolderOutcome.Shares,
  },
  // A chat that waits for the folder has the builder at the screen: a lane's first start yields to it, and
  // 10db's git work runs because it moves nothing a parked message depends on.
  [FolderHolderKind.WaitingChat]: {
    [FolderAsker.LaneStart]: FolderOutcome.Waits,
    [FolderAsker.GitWork]: FolderOutcome.Shares,
    [FolderAsker.ChatTurn]: FolderOutcome.Shares,
    [FolderAsker.Takeover]: FolderOutcome.Shares,
  },
  [FolderHolderKind.Takeover]: {
    [FolderAsker.LaneStart]: FolderOutcome.Waits,
    [FolderAsker.GitWork]: FolderOutcome.Waits,
    [FolderAsker.ChatTurn]: FolderOutcome.Shares,
    [FolderAsker.Takeover]: FolderOutcome.Shares,
  },
};

/** What `holder` does to `asker`. */
export function exclusion(holder: FolderHolderKind, asker: FolderAsker): FolderOutcome {
  return TABLE[holder][asker];
}

function quoted(name: string): string {
  return `‘${name}’`;
}

/** The holder as a sentence part: "the task ‘Bump vite’ and 2 more". */
export function holderWords(holder: FolderHolderDto): string {
  switch (holder.kind) {
    case FolderHolderKind.Lane:
      return holder.more > 0
        ? `the task ${quoted(holder.name)} and ${String(holder.more)} more`
        : `the task ${quoted(holder.name)}`;
    case FolderHolderKind.GitWork:
      return `10db ${holder.what ?? 'working in Your folder'}`;
    case FolderHolderKind.ChatTurn:
    case FolderHolderKind.WaitingChat:
      return `the chat ${quoted(holder.name)}`;
    case FolderHolderKind.Takeover:
      return `the chat ${quoted(holder.name)} in your terminal`;
  }
}
