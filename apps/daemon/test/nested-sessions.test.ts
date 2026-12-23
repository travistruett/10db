import {
  ConversationItemAuthor,
  ConversationItemKind,
  NestedKnows,
  parseItemBody,
  type ChatDto,
} from '@10db/contracts';
import { getConversation, insertFiles, listFiles, listItems } from '@10db/db';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SessionEndReason } from '../src/sessions';
import { chatWorld, type ChatWorld } from './chat-world';

// A nested session's first start on a real store, the explore engine and the fake adapter: it begins as a copy
// of its parent's agent session as that stood, and from the text of what was said there when it can't.

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

const say = async (chat: ChatDto, text: string): Promise<void> => {
  w.chat.send(chat.conversationId, { text, mentions: [], pictures: [] });
  await w.engine.settled(chat.conversationId);
};
const nest = (parent: ChatDto, knows: NestedKnows = NestedKnows.Conversation): ChatDto =>
  w.chat.create({
    projectId: w.project.id,
    model: null,
    tabPosition: 0,
    parent: { chatId: parent.id, knows },
  });
const thread = (chat: ChatDto) =>
  getConversation(w.state.db, chat.conversationId).providerSessionId;
const lastSpec = () => {
  const session = w.adapter.shapeSessions.at(-1);
  if (session === undefined) throw new Error('No session was opened');
  return session.spec;
};
const notices = (chat: ChatDto): string[] =>
  listItems(w.state.db, chat.conversationId, {})
    .filter(
      (item) =>
        item.kind === ConversationItemKind.Notice && item.author === ConversationItemAuthor.System,
    )
    .map((item) => JSON.stringify(item.body));

describe('a nested session', () => {
  it('starts as a copy of its parent mid-turn, and leaves the parent’s turn and session alone', async () => {
    w = chatWorld();
    const parent = w.open();
    await say(parent, 'The code word is marmalade.');
    const parentThread = thread(parent);

    let endTurn: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      w.adapter.shapeBehaviour = async () => {
        resolve();
        await new Promise<void>((r) => {
          endTurn = r;
        });
        return { text: 'Refactored.' };
      };
    });
    w.chat.send(parent.conversationId, { text: 'Refactor it all.', mentions: [], pictures: [] });
    await held;
    w.adapter.shapeBehaviour = () => Promise.resolve({ text: 'Marmalade.' });
    const child = nest(parent);
    await say(child, 'What is the code word?');

    expect(lastSpec()).toMatchObject({ resumeProviderSessionId: parentThread, resumeAsCopy: true });
    expect(lastSpec().prompt).toContain('split off from the session "The code word is marmalade"');
    expect(lastSpec().prompt).toContain('What is the code word?');
    expect(thread(child)).not.toBe(parentThread);
    expect(w.chat.get(child.id).parent?.seq).toBe(
      getConversation(w.state.db, parent.conversationId).nextSeq - 1,
    );
    expect(notices(child)).toEqual([]);

    endTurn();
    await w.engine.settled(parent.conversationId);
    expect(thread(parent)).toBe(parentThread);
    const reply = listItems(w.state.db, parent.conversationId, {}).findLast(
      (item) => item.kind === ConversationItemKind.AgentMessage,
    );
    expect(reply && parseItemBody(ConversationItemKind.AgentMessage, reply.body).text).toBe(
      'Refactored.',
    );
  });

  it('starts from the text when the copy fails, and never learns what its parent says later', async () => {
    w = chatWorld();
    const parent = w.open();
    await say(parent, 'The code word is marmalade.');
    w.adapter.shapeStartFailure = (spec) =>
      spec.resumeAsCopy === true
        ? { reason: SessionEndReason.Error, message: 'No conversation found' }
        : null;
    const child = nest(parent);
    // Claude Code says a session has started again at each turn.
    w.adapter.shapeBehaviour = (turn) => {
      turn.emit({ type: 'started', providerSessionId: thread(child) ?? '', pid: null });
      return Promise.resolve({ text: 'Marmalade.' });
    };
    await say(child, 'What is the code word?');

    expect(lastSpec().resumeProviderSessionId).toBeNull();
    expect(lastSpec().prompt).toContain('What is the code word?');
    expect(lastSpec().prompt).toContain('Builder: The code word is marmalade.');
    expect(lastSpec().prompt).not.toContain('Builder: What is the code word?');
    expect(notices(child).filter((text) => text.includes('couldn’t copy'))).toHaveLength(1);

    // Its own session is lost too, after the parent has moved on.
    await say(parent, 'The code word is now custard.');
    w.adapter.shapeStartFailure = (spec) =>
      spec.resumeProviderSessionId === null
        ? null
        : { reason: SessionEndReason.Error, message: 'No conversation found' };
    await w.engine.relocate(child.conversationId);
    await say(child, 'And now?');
    expect(lastSpec().prompt).toContain('marmalade');
    expect(lastSpec().prompt).toContain('Builder: What is the code word?');
    expect(lastSpec().prompt).not.toContain('custard');
  });

  it('keeps its parent’s files after the parent is archived, and knows nothing when asked to', async () => {
    w = chatWorld();
    const parent = w.open();
    const dir = join(w.dataDir, 'shapes', 'parent-files');
    mkdirSync(dir, { recursive: true });
    const storedPath = join(dir, 'brief.md');
    writeFileSync(storedPath, 'Ship it.');
    w.state.write((ctx) =>
      insertFiles(ctx, parent.conversationId, null, [
        { name: 'brief.md', mediaType: 'text/markdown', size: 8, sha256: null, storedPath },
      ]),
    );
    await say(parent, 'Read the brief.');
    const child = nest(parent);
    const blank = nest(parent, NestedKnows.Nothing);
    await w.chat.archive(parent.id);

    await say(child, 'What does the brief say?');
    const [copy] = listFiles(w.state.db, child.conversationId);
    expect(copy?.storedPath).not.toBe(storedPath);
    expect(existsSync(copy?.storedPath ?? '')).toBe(true);
    expect(lastSpec().prompt).toContain(copy?.storedPath);

    // A later start from the text still says where they are.
    w.adapter.shapeStartFailure = (spec) =>
      spec.resumeProviderSessionId === null
        ? null
        : { reason: SessionEndReason.Error, message: 'No conversation found' };
    await w.engine.relocate(child.conversationId);
    await say(child, 'And who wrote it?');
    expect(lastSpec().resumeProviderSessionId).toBeNull();
    expect(lastSpec().prompt).toContain(copy?.storedPath);

    await say(blank, 'Hello');
    expect(lastSpec().resumeProviderSessionId).toBeNull();
    expect(lastSpec().prompt).not.toContain('Read the brief');
    expect(listFiles(w.state.db, blank.conversationId)).toEqual([]);
  });

  it('nests two deep, each below the last of its parent’s, and no deeper', async () => {
    w = chatWorld();
    const parent = w.open();
    const other = w.open(1);
    const first = nest(parent);
    const second = nest(parent);
    const inFirst = nest(first);
    expect(w.chat.open().map((chat) => chat.id)).toEqual([
      parent.id,
      first.id,
      inFirst.id,
      second.id,
      other.id,
    ]);
    expect(() => nest(inFirst)).toThrow('two levels deep');
    await w.engine.settled(parent.conversationId);
  });
});
