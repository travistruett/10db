import { describe, expect, it } from 'vitest';
import { createUnansweredMessages, type UnansweredMessages } from './unanswered-messages';

/** A message sent into a running turn, then what the model did with it. */
const rows: readonly {
  readonly did: string;
  readonly run: (messages: UnansweredMessages) => void;
  readonly words?: string;
  readonly owed: boolean;
}[] = [
  {
    did: 'thinks, calls a tool and sums up later',
    run: (m) => {
      m.roundClosed();
      m.reply('r2');
      m.acted();
      m.roundClosed();
      m.reply('r3');
      m.spoke();
    },
    words: 'Done.',
    owed: true,
  },
  {
    did: 'answers before its next tool call',
    run: (m) => {
      m.roundClosed();
      m.reply('r2');
      m.spoke();
      m.acted();
    },
    owed: false,
  },
  {
    did: 'ends the turn on an answer not yet read off the stream',
    run: (m) => {
      m.roundClosed();
    },
    words: 'Yes, it does.',
    owed: false,
  },
  {
    did: 'ends the turn with nothing but thinking',
    run: (m) => {
      m.roundClosed();
      m.reply('r2');
    },
    owed: true,
  },
  {
    did: 'writes on in the reply it was already writing, so the message runs as its own turn',
    run: (m) => {
      m.reply('r1');
      m.spoke();
    },
    words: 'Done.',
    owed: false,
  },
  {
    did: 'records it, as Codex does, and works on',
    run: (m) => {
      m.read('a');
      m.acted();
    },
    owed: true,
  },
];

describe('a message sent into a running turn', () => {
  it.each(rows)('is owed a reply or not: the model $did', ({ run, words, owed }) => {
    const messages = createUnansweredMessages();
    messages.reply('r1');
    messages.sent('a', 'Does it cover the footer?');
    run(messages);
    expect(messages.takeUnanswered(words)).toEqual(owed ? ['Does it cover the footer?'] : []);
    // Each message is asked for once: a turn is never held twice for it.
    expect(messages.takeUnanswered()).toEqual([]);
  });
});
