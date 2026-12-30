import {
  Answerer,
  ChatContextLimit,
  ConversationItemKind,
  ConversationState,
  parseItemBody,
} from '@10db/contracts';
import { listItems } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { IDLE_MS } from '../src/conversation/explore-engine';
import { SessionEndReason } from '../src/sessions';
import { chatWorld, type ChatWorld } from './chat-world';
import { waitFor } from './fixtures';

// A chat past its context limit is asked for a hand-off note before a fresh session follows it, on a real store,
// the explore engine and the fake adapter.

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

type Turn = Parameters<ChatWorld['adapter']['shapeBehaviour']>[0];

/** The session writes `text`, reports how full its window is and completes its turn. */
function endsTurn(
  turn: Turn,
  text: string,
  { percentage, maxTokens }: { readonly percentage: number; readonly maxTokens: number },
): void {
  turn.emit({ type: 'message', itemId: text, text });
  turn.emit({
    type: 'context',
    percentage,
    totalTokens: (percentage / 100) * maxTokens,
    maxTokens,
  });
  turn.emit({
    type: 'turn_complete',
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    cacheWriteTokens: 0,
    calls: 0,
    costUsd: 0,
  });
}

it('goes on in a fresh session, with what was said and what waited, when the note’s session dies', async () => {
  w = chatWorld();
  const chat = w.open();
  const say = (text: string) =>
    w.chat.send(chat.conversationId, { text, mentions: [], pictures: [] }, Answerer.Builder);
  let first: Turn | undefined;
  // The first turn ends past the limit and never gives its session back, so the request is never answered.
  w.adapter.shapeBehaviour = (turn) => {
    first = turn;
    endsTurn(turn, 'Blue it is.', { percentage: 80, maxTokens: 200_000 });
    return new Promise<never>(() => undefined);
  };
  say('use the blue one');
  await waitFor(() => w.engine.view(chat.conversationId).freshStart === 'writing');
  say('and then ship it');

  const prompts: string[] = [];
  w.adapter.shapeBehaviour = (turn) => {
    prompts.push(turn.message);
    return Promise.resolve({ text: 'Shipping.' });
  };
  first?.emit({ type: 'ended', reason: SessionEndReason.Error, message: 'the agent died' });
  await w.engine.settled(chat.conversationId);

  expect(w.adapter.shapeSessions).toHaveLength(2);
  expect(w.adapter.shapeSessions[1]?.spec.resumeProviderSessionId).toBeNull();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('Builder: use the blue one');
  expect(prompts[0]).toContain('and then ship it');
  // The request is 10db's line: the fresh session is not told of it.
  expect(prompts[0]).not.toContain('hand-off note for it now');
  const notices = listItems(w.state.db, chat.conversationId, {}).flatMap((item) => {
    if (item.kind !== ConversationItemKind.Notice) return [];
    const body = parseItemBody(item.kind, item.body);
    return 'text' in body ? [body.text] : [];
  });
  expect(notices).toContain(
    'No hand-off note could be written. Continued in a fresh session from the recent messages.',
  );
  expect(w.engine.view(chat.conversationId).state).toBe(ConversationState.IdleWarm);
});

it('writes the note of a chat put back on Standard while cold in a session that still holds all it said', async () => {
  w = chatWorld();
  const chat = w.open();
  const view = () => w.engine.view(chat.conversationId);
  // Half of the raised window: more than the agent's own window holds.
  const half = { percentage: 50, maxTokens: 1_000_000 };
  let last: Turn | undefined;
  w.adapter.shapeBehaviour = (turn) => {
    last = turn;
    endsTurn(turn, 'Understood.', half);
    return new Promise<never>(() => undefined);
  };
  const say = (text: string) =>
    w.chat.send(chat.conversationId, { text, mentions: [], pictures: [] }, Answerer.Builder);

  await w.chat.patch(chat.id, { contextLimit: ChatContextLimit.Longer });
  say('use the blue one');
  await waitFor(() => view().state === ConversationState.IdleWarm);
  expect(view().freshStart).toBe('available');
  w.clock.advance(IDLE_MS);
  await waitFor(() => view().state === ConversationState.IdleCold);
  await w.chat.patch(chat.id, { contextLimit: ChatContextLimit.Standard });

  say('and then ship it');
  await waitFor(() => view().freshStart === 'writing');
  expect(w.adapter.shapeSessions[1]?.sent.join()).toContain('hand-off note for it now');
  if (last === undefined) throw new Error('no turn ran');
  endsTurn(last, 'Next step: ship the blue one.', half);
  await waitFor(() => view().freshStart !== 'writing');
  say('what is left?');
  await waitFor(() => w.adapter.shapeSessions.length === 3);

  const specs = w.adapter.shapeSessions.map(({ spec }) => ({
    resumes: spec.resumeProviderSessionId,
    window: spec.contextWindow,
  }));
  expect(specs).toEqual([
    { resumes: null, window: 1_000_000 },
    { resumes: 'fake-shape-1', window: 1_000_000 },
    { resumes: null, window: undefined },
  ]);
});
