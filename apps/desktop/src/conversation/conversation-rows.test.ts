import { ConversationItemDto, mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { collapseWork, conversationRows, rowHolding } from './conversation-rows';
import { itemEntries } from './item-entries';
import type { LiveItems } from './live-items';

const AT = '2026-01-01T00:00:00.000Z';

/** A stored call: its item has an id of its own, and `parentId` names the call above it. */
function stored(callId: string, harnessTool: string, parentId: string | null) {
  const item = ConversationItemDto.parse({
    id: mintId('ConversationItem'),
    conversationId: mintId('Conversation'),
    seq: 1,
    author: 'agent',
    partial: false,
    hasFull: false,
    deliveredAt: null,
    createdAt: AT,
    kind: 'tool_call',
    call: {
      id: callId,
      harnessTool,
      status: 'done',
      title: harnessTool,
      startedAt: AT,
      durationMs: 1,
      parentId,
      refusal: null,
      deniedBy: null,
      limit: null,
      soft: null,
      failure: null,
      ...(harnessTool === 'Agent'
        ? { kind: 'subagent', agent: 'reviewer', promptPreview: 'Review', model: null }
        : { kind: 'other', name: harnessTool, inputPreview: '{}' }),
    },
  });
  if (item.kind !== 'tool_call') throw new Error('not a call');
  return item;
}

describe('conversation rows', () => {
  it('keeps a subagent’s calls under its row, a nested one’s too, and no hand-back', () => {
    // The outer subagent still runs, so its call is live; what it did is already stored.
    const running = stored('toolu_agent', 'Agent', null);
    const handBack = stored('toolu_back_inner', 'SubagentHandback', 'toolu_inner');
    const live: LiveItems = new Map(
      [running, handBack].map((item) => [
        item.id,
        { kind: 'tool_call', call: item.call, output: '', outputOffset: 0 },
      ]),
    );
    const grep = stored('toolu_grep', 'Grep', 'toolu_inner');
    const saved = [
      stored('toolu_bash', 'Bash', 'toolu_agent'),
      stored('toolu_inner', 'Agent', 'toolu_agent'),
      grep,
      stored('toolu_back', 'SubagentHandback', 'toolu_agent'),
    ];
    const rows = conversationRows(
      itemEntries(saved, live, {
        sendNow: () => undefined,
        label: 'Claude',
        receipts: true,
        working: true,
        cards: [],
      }),
    );
    expect(
      rows.map((row) =>
        row.kind === 'tool'
          ? { call: row.entry.call.id, nested: row.nested.map((n) => n.call.id) }
          : row.kind,
      ),
    ).toEqual([{ call: 'toolu_agent', nested: ['toolu_bash', 'toolu_inner', 'toolu_grep'] }]);
    // Find reaches a call inside: the run of work and the subagent's row both open.
    expect(rowHolding(collapseWork(rows), grep.id)?.openIds).toEqual([
      `work:${running.id}`,
      'toolu_agent',
    ]);
  });
});
