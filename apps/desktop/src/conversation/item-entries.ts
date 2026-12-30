import {
  agentWordsOf,
  Answerer,
  CARD_CALL_NAME_DETAIL,
  ConversationState,
  InboxState,
  isFromAgent,
  isFromTenDb,
  OUTPUT_TAIL_CHARS,
  PermissionChoice,
  ToolCallStatus,
  type ConversationDto,
  type ConversationItemDto,
  type InboxItemDto,
  type TaskId,
  type ToolCallView,
  counted,
} from '@10db/contracts';
import { createElement } from 'react';
import { cardCallOf, detailLine } from '../views/inbox/card-reason';
import { BrowserPicture } from './browser-picture';
import { formatElapsed } from './elapsed';
import { type ConversationEntry, MessageSender } from './entry';
import type { LiveCall, LiveItems } from './live-items';
import { MentionChips } from './mention-chips';
import { MessageWait } from './message-wait';

// A conversation's stored items, then what streams now, as the kit's entries. The kinds every
// conversation has are mapped here; a screen maps its own (Plan's events, a task's rows) before or after.

type Item<K extends ConversationItemDto['kind']> = Extract<ConversationItemDto, { kind: K }>;

/** The turn a message sent now waits behind: when it began, and whether it waits on a card rather than runs a step. */
export interface TurnAhead {
  readonly since: string;
  readonly onCard: boolean;
}

/** The turn that runs or waits on a card; null where none does, as one that starts or stops is about to take what waits. */
export function turnAhead({
  state,
  turnStartedAt,
}: Pick<ConversationDto, 'state' | 'turnStartedAt'>): TurnAhead | null {
  const onCard = state === ConversationState.WaitingCard;
  if (turnStartedAt === null || (state !== ConversationState.Running && !onCard)) return null;
  return { since: turnStartedAt, onCard };
}

export interface ItemEntryOptions {
  /** Sends what waits: under the Send Now line after a stop, or behind the running step, which it stops. */
  readonly sendNow: () => void;
  /** The agent's name as its capabilities give it. */
  readonly label: string;
  /** The agent says which sent messages a turn took. */
  readonly receipts: boolean;
  /** A turn is under way. */
  readonly working: boolean;
  /** The turn a message not yet read waits behind (`turnAhead`); without it no message shows that it waits. */
  readonly ahead?: TurnAhead | null;
  /** A press of Send Now is on its way. */
  readonly sending?: boolean;
  /** The message Send Now stands under, the last of those that wait since it sends them all; `itemEntries` sets it. */
  readonly sendNowUnder?: string;
  /** What the session is running, which a message not yet read waits behind; `itemEntries` sets it. */
  readonly waitingOn?: string;
  /** The session is in the builder's terminal: a message not yet sent waits for Hand Back. */
  readonly inTerminal?: boolean;
  /** The Inbox cards the conversation has asked, open or answered: an answered one leaves a history line. */
  readonly cards: readonly InboxItemDto[];
  /** Opens the task Do It made, from the row that says the chat handed its work to it; without it the row has no Open. */
  readonly openTask?: (task: {
    readonly taskId: TaskId;
    readonly title: string;
    readonly place: 'worktree' | 'here';
  }) => void;
  /**
   * The screen's own map for the kinds it owns (a Plan's events): undefined leaves the item to the kit,
   * null draws nothing.
   */
  readonly own?: (item: ConversationItemDto) => ConversationEntry | null | undefined;
}

/**
 * What a permission card asked about: the call when it has one, else its title without the question mark. A card
 * that says its whole call in words is named by them, never by its input as JSON; one whose title says a limit
 * keeps them in its detail. "Let the agent use X?" is named "using X", which reads after "You allowed".
 */
function askedOf(card: InboxItemDto): string {
  const summary = detailLine(card, 'summary');
  if (cardCallOf(card) === null && summary !== null) return summary;
  return (detailLine(card, CARD_CALL_NAME_DETAIL) ?? card.title)
    .replace(/\?$/, '')
    .replace(/^Let the agent use /, 'using ');
}

/** What the builder, or an agent, answered on a card: words, the call it was about, and what follows it. */
export function answeredLine(card: InboxItemDto): {
  text: string;
  call?: string;
  tail?: string;
  tone: 'info' | 'allowed' | 'refused';
} | null {
  const choice = card.answer?.choice;
  if (choice === undefined) return null;
  const note = card.answer?.note;
  const call = askedOf(card);
  const agents = card.answer?.answerer === Answerer.Agent;
  const who = agents ? 'An agent' : 'You';
  const forYou = agents ? ' for you' : '';
  switch (choice) {
    case PermissionChoice.AllowOnce:
      return { text: `${who} allowed`, call, tail: forYou, tone: 'allowed' };
    case PermissionChoice.AllowWorkstream:
      return { text: `${who} allowed`, call, tail: `${forYou} for the session`, tone: 'allowed' };
    case PermissionChoice.AllowProject:
      return { text: `${who} allowed`, call, tail: `${forYou} in the project`, tone: 'allowed' };
    case PermissionChoice.AllowChat:
      return { text: `${who} allowed`, call, tail: `${forYou} in this turn`, tone: 'allowed' };
    case PermissionChoice.Deny:
      return {
        text: `${who} said no to`,
        call,
        tail: note === undefined ? forYou : `${forYou}: ${agentWordsOf(note)}`,
        tone: 'refused',
      };
    default:
      return { text: `${who} answered${forYou}: ${choice}`, tone: 'info' };
  }
}

/** Who wrote a message in the builder's place, by its mark; undefined for the builder's own. */
export function senderOf(text: string): MessageSender | undefined {
  if (isFromTenDb(text)) return MessageSender.TenDb;
  return isFromAgent(text) ? MessageSender.Agent : undefined;
}

function messageEntry(item: Item<'message'>, opts: ItemEntryOptions): ConversationEntry {
  // A carry-on and a request for a hand-off note are 10db's lines to the session, not something the builder
  // said: the builder reads `shown`.
  if (item.purpose === 'carry_on' || item.purpose === 'handoff')
    return { kind: 'notice', id: item.id, text: item.shown ?? item.text, tone: 'info' };
  const held = opts.inTerminal === true && item.deliveredAt === null;
  const last = !held && opts.sendNowUnder === item.id;
  const onCard = last && opts.ahead?.onCard === true;
  const waits = held ? 'Held until you hand back' : onCard ? 'Waits for your answer' : null;
  const files = item.attached ?? [];
  const extra =
    files.length === 0 && item.mentions.length === 0
      ? null
      : createElement(MentionChips, { files, paths: item.mentions });
  const below =
    !held && !last
      ? undefined
      : createElement(MessageWait, {
          waits,
          sendNow:
            last && !onCard
              ? {
                  label: opts.label,
                  behind: opts.waitingOn,
                  sending: opts.sending === true,
                  send: opts.sendNow,
                }
              : null,
        });
  return {
    kind: 'builder',
    id: item.id,
    text: agentWordsOf(item.text),
    sender: senderOf(item.text),
    extra,
    below,
  };
}

/** The call a subagent hands its result back with: its plumbing, which draws nothing. */
const isHandBack = (call: ToolCallView): boolean => call.harnessTool === 'SubagentHandback';

/**
 * The entry a stored item draws as, or null when it draws nothing (a digest, an open card, a settled
 * marker, a subagent's hand-back). A kind a screen owns (`shape_event`) is its own to map: it gets null here.
 */
export function itemEntry(
  item: ConversationItemDto,
  opts: ItemEntryOptions,
): ConversationEntry | null {
  const { id } = item;
  switch (item.kind) {
    case 'message':
      return messageEntry(item, opts);
    case 'agent_message':
      // A note's text (a resume, a model change) is 10db speaking, not either side.
      return item.author === 'system'
        ? { kind: 'notice', id, text: item.text, tone: 'info' }
        : { kind: 'reply', id, text: item.text, partial: item.partial };
    case 'reasoning':
      return { kind: 'reasoning', id, text: item.text, durationMs: null };
    case 'tool_call':
      return isHandBack(item.call) ? null : { kind: 'tool', id, call: item.call };
    case 'notice':
      if (item.handedTo !== undefined) {
        const { taskId, title, place } = item.handedTo;
        const { openTask } = opts;
        return {
          kind: 'divider',
          id,
          text:
            place === 'here'
              ? `Started a pass: ${title} · Your folder`
              : `Started a task: ${title} · Separate copy`,
          action:
            openTask === undefined
              ? null
              : {
                  label: 'Open',
                  onClick: () => {
                    openTask({ taskId, title, place });
                  },
                },
        };
      }
      if (item.picture !== undefined) {
        const { conversationId, picture, text } = item;
        return {
          kind: 'notice',
          id,
          text,
          tone: 'info',
          extra: createElement(BrowserPicture, { conversationId, picture, alt: text }),
        };
      }
      return item.change === undefined
        ? { kind: 'notice', id, text: item.text, tone: 'info' }
        : {
            kind: 'divider',
            id,
            text: `Now on ${item.change.label} · ${item.change.model}`,
            action: null,
          };
    case 'card': {
      const card = opts.cards.find((c) => c.id === item.inboxItemId);
      if (card === undefined || card.state === InboxState.Open) return null;
      const line = answeredLine(card);
      return line === null ? null : { kind: 'notice', id, ...line };
    }
    case 'plan':
      return {
        kind: 'notice',
        id,
        text: `Made a plan · ${counted(item.steps.length, 'step', 'steps')}`,
        tone: 'info',
      };
    case 'turn_marker':
      return item.resolvedAt === null
        ? {
            kind: 'divider',
            id,
            text: 'The session stopped before these were sent.',
            action: { label: 'Send Now', onClick: opts.sendNow },
          }
        : null;
    case 'digest':
    case 'shape_event':
    case 'second_opinion':
      return null;
  }
}

/** A running command shows the output streamed so far, its tail as the stored call keeps it. */
function withOutput(call: ToolCallView, output: LiveCall['output']): ToolCallView {
  if (call.kind !== 'command' || output === '') return call;
  return { ...call, outputTail: output.slice(-OUTPUT_TAIL_CHARS) };
}

/** What streams now, after what is stored: a reply as it arrives, the agent's thinking, a call. */
export function liveEntries(live: LiveItems, stored: ReadonlySet<string>): ConversationEntry[] {
  return [...live].flatMap(([id, item]): ConversationEntry[] => {
    if (stored.has(id)) return [];
    switch (item.kind) {
      case 'agent_message':
        return [{ kind: 'reply', id, text: item.text, partial: false, streaming: true }];
      case 'reasoning':
        return [{ kind: 'reasoning', id, text: item.text, durationMs: null, streaming: true }];
      case 'tool_call':
        return item.call === null || isHandBack(item.call)
          ? []
          : [{ kind: 'tool', id, call: withOutput(item.call, item.output) }];
    }
  });
}

/** A turn shorter than this has no "Worked for" line. */
const TURN_LENGTH_MIN_MS = 2_000;

/**
 * The "Worked for" line closing each settled agent turn, keyed by the id of the turn's last agent item:
 * from the turn's first builder message to that item's creation, the span the working line's clock
 * counted. A message sent while the conversation was idle starts its turn when it was sent, since the
 * provider confirms it (`deliveredAt`) seconds later, after a cold start; one sent behind a turn still
 * running started its own when that turn ended, so it counts from `deliveredAt`. A turn still running
 * has none, nor one whose times don't read.
 */
function turnLengths(items: readonly ConversationItemDto[], working: boolean): Map<string, string> {
  const out = new Map<string, string>();
  let began: number | null = null;
  let last: ConversationItemDto | null = null;
  let earlierEnd = Number.NEGATIVE_INFINITY;
  const settle = (): void => {
    if (began !== null && last !== null) {
      const ms = Date.parse(last.createdAt) - began;
      if (ms >= TURN_LENGTH_MIN_MS) out.set(last.id, formatElapsed(ms));
    }
    if (last !== null) earlierEnd = Date.parse(last.createdAt);
    began = null;
    last = null;
  };
  for (const item of items) {
    if (item.kind === 'message' && item.purpose !== 'carry_on') {
      // Queued messages in a row belong to one turn: it began with the first.
      if (last !== null) settle();
      if (began === null) {
        const sent = Date.parse(item.createdAt);
        const at = sent < earlierEnd ? Date.parse(item.deliveredAt ?? item.createdAt) : sent;
        began = Number.isNaN(at) ? null : at;
      }
    } else if (
      item.kind === 'agent_message' ||
      item.kind === 'reasoning' ||
      item.kind === 'tool_call'
    ) {
      last = item;
    }
  }
  if (!working) settle();
  return out;
}

/** The longest thinking a duration is believed for; a longer gap is a pause, not thought. */
const LONGEST_THOUGHT_MS = 60 * 60 * 1000;

/**
 * How long the agent thought: thinking starts when the item before it lands. Null for the first item
 * of a conversation or a gap that is negative or longer than an hour.
 */
export function thoughtMs(
  before: ConversationItemDto | undefined,
  item: ConversationItemDto,
): number | null {
  if (before === undefined) return null;
  const ms = Date.parse(item.createdAt) - Date.parse(before.createdAt);
  return Number.isFinite(ms) && ms >= 0 && ms <= LONGEST_THOUGHT_MS ? ms : null;
}

/**
 * The session's own running commands, subagents and tool server calls, in the waiting line's words;
 * undefined with none. A read or an edit ends too soon to be what a message waits for.
 */
function runningNow(calls: readonly ToolCallView[]): string | undefined {
  const named = calls
    .filter((call) => call.status === ToolCallStatus.Running && call.parentId === null)
    .flatMap((call) => {
      if (call.kind === 'subagent') return [`the ${call.agent} agent`];
      return call.kind === 'command' || call.kind === 'mcp' ? [call.title] : [];
    });
  const [first, ...more] = named;
  if (first === undefined) return undefined;
  return more.length === 0 ? first : `${first} and ${String(more.length)} more`;
}

/** The last message the agent has not read and the turn did not begin with: a turn's own are being answered. */
function lastWaiting(
  items: readonly ConversationItemDto[],
  { ahead, receipts }: ItemEntryOptions,
): string | undefined {
  if (!receipts || ahead === null || ahead === undefined) return undefined;
  const began = Date.parse(ahead.since);
  return items.findLast(
    (item) =>
      item.kind === 'message' && item.deliveredAt === null && Date.parse(item.createdAt) > began,
  )?.id;
}

/** The entries a conversation draws as: its stored items in `seq` order, then what streams. */
export function itemEntries(
  items: readonly ConversationItemDto[],
  live: LiveItems,
  opts: ItemEntryOptions,
): readonly ConversationEntry[] {
  const stored = new Set<string>(items.map((item) => item.id));
  const lengths = turnLengths(items, opts.working);
  const waitingOn = runningNow([
    ...items.flatMap((item) => (item.kind === 'tool_call' ? [item.call] : [])),
    ...[...live].flatMap(([id, held]) =>
      held.kind === 'tool_call' && held.call !== null && !stored.has(id) ? [held.call] : [],
    ),
  ]);
  const under = lastWaiting(items, opts);
  const shown = {
    ...opts,
    ...(waitingOn === undefined ? {} : { waitingOn }),
    ...(under === undefined ? {} : { sendNowUnder: under }),
  };
  const closing = (item: ConversationItemDto): ConversationEntry[] => {
    const length = lengths.get(item.id);
    return length === undefined
      ? []
      : [{ kind: 'turn_length', id: `worked:${item.id}`, text: `Worked for ${length}` }];
  };
  return [
    ...items.flatMap((item, i) => {
      const own = opts.own?.(item);
      const entry = own === undefined ? itemEntry(item, shown) : own;
      if (entry === null) return closing(item);
      return [
        entry.kind === 'reasoning' && item.kind === 'reasoning'
          ? { ...entry, durationMs: thoughtMs(items[i - 1], item) }
          : entry,
        ...closing(item),
      ];
    }),
    ...liveEntries(live, stored),
  ];
}
