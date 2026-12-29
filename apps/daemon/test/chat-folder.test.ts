import {
  Answerer,
  ConversationItemKind,
  parseItemBody,
  ChatId,
  PermissionChoice,
  type ChatDto,
  type InboxItemDto,
} from '@10db/contracts';
import { getConversation, listInbox, listItems, setChatWork } from '@10db/db';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ToolDecision } from '../src/sessions';
import { brokerPrepare } from './broker-prepare';
import { chatWorld, type ChatWorld } from './chat-world';
import { waitFor } from './fixtures';

// Sessions spec §7.3: a chat holds Your folder exactly while its turn runs, takes it only when nothing of
// 10db's holds it, and says so in its thread, on a real store, the explore engine and the fake adapter.

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

/** A session working in the checkout: only such a session takes the folder for its turn. */
function openHere(tabPosition?: number): ChatDto {
  const chat = w.open(tabPosition);
  w.state.write((ctx) => setChatWork(ctx, ChatId.parse(chat.id), null, { place: 'here' }));
  return chat;
}

const say = (chat: ChatDto, text: string) =>
  w.chat.send(chat.conversationId, { text, mentions: [], pictures: [] }, Answerer.Builder);

const notices = (chat: ChatDto): string[] =>
  listItems(w.state.db, chat.conversationId, {})
    .filter((i) => i.kind === ConversationItemKind.Notice)
    .map((i) => parseItemBody(i.kind, i.body))
    .flatMap((b) => ('text' in b && typeof b.text === 'string' ? [b.text] : []));

describe('a chat’s turn and Your folder', () => {
  it('holds the folder while the turn runs and gives it back when it ends', async () => {
    w = chatWorld();
    const chat = openHere();
    say(chat, 'fix it');
    expect(w.folderHold.holdsTurn(chat.id)).toBe(true);
    await w.engine.settled(chat.conversationId);
    expect(w.folderHold.holdsTurn(chat.id)).toBe(false);
    expect(notices(chat)).toEqual([]);
    expect(w.folderHold.holders(w.project.id)).toEqual([]);
  });

  it('keeps the hold through a chained turn and takes it once', async () => {
    w = chatWorld();
    const chat = openHere();
    const { started, release } = w.holdNextTurn();
    say(chat, 'one');
    await started;
    say(chat, 'two');
    expect(w.folderHold.holdsTurn(chat.id)).toBe(true);
    release();
    await w.engine.settled(chat.conversationId);
    expect(w.folderHold.holdsTurn(chat.id)).toBe(false);
  });
});

const outsideTest = () => ({
  toolName: 'Bash',
  input: { command: 'pnpm test', dangerouslyDisableSandbox: true },
  toolUseId: 't1',
  escalated: false,
  signal: new AbortController().signal,
});
const openCards = (): InboxItemDto[] => listInbox(w.state.db, { states: ['OPEN'] });

describe('a chat’s remembered command outside the sandbox', () => {
  it('forgets it when the turn ends and when another chat joins the checkout', async () => {
    w = chatWorld({ prepare: brokerPrepare(() => w) });
    const chat = openHere();
    const other = openHere(1);
    const seen: {
      readonly what: string;
      readonly decision: ToolDecision;
      readonly asked: boolean;
    }[] = [];
    // Runs the command once, answering its card with `answer` if one opens.
    const run = async (
      ask: (req: ReturnType<typeof outsideTest>) => Promise<ToolDecision>,
      what: string,
      answer: PermissionChoice,
    ): Promise<void> => {
      const pending = ask(outsideTest());
      let decided = false;
      void pending.then(() => {
        decided = true;
      });
      // A card, or null once the call was decided with none.
      const card = await waitFor(() => openCards()[0] ?? (decided ? null : undefined));
      if (card !== null) w.inbox.answer(card.id, { choice: answer });
      seen.push({ what, decision: await pending, asked: card !== null });
    };
    w.adapter.shapeBehaviour = async (turn) => {
      if (turn.message.includes('join')) return { text: 'Joined.' };
      const ask = (req: ReturnType<typeof outsideTest>) => turn.spec.canUseTool(req);
      if (turn.message.includes('two')) {
        await run(ask, 'next turn', PermissionChoice.Deny);
        return { text: 'Done.' };
      }
      await run(ask, 'first', PermissionChoice.AllowChat);
      await run(ask, 'again', PermissionChoice.Deny);
      // Another chat's turn shares the checkout and ends; what it may have changed is unseen by this session.
      say(other, 'join');
      await w.engine.settled(other.conversationId);
      await waitFor(() => !w.folderHold.holdsTurn(other.id));
      await run(ask, 'after a join', PermissionChoice.AllowChat);
      await run(ask, 'again after the join', PermissionChoice.Deny);
      return { text: 'Done.' };
    };
    say(chat, 'one');
    await w.engine.settled(chat.conversationId);
    say(chat, 'two');
    await w.engine.settled(chat.conversationId);
    expect(seen.map((s) => [s.what, s.asked, s.decision.behavior])).toEqual([
      ['first', true, 'allow'],
      ['again', false, 'allow'],
      ['after a join', true, 'allow'],
      ['again after the join', false, 'allow'],
      ['next turn', true, 'deny'],
    ]);
  });
});

describe('a chat’s own saved tool results and background output', () => {
  it('reads what was saved for its running session, and nothing saved for another', async () => {
    const tempDirOf = (name: string): string => join(w.dataDir, name);
    w = chatWorld({
      prepare: async (input) => {
        // Made before the session, as a sandbox's temp dir is: the judge resolves its real path.
        mkdirSync(tempDirOf('own-temp'));
        return { ...(await brokerPrepare(() => w)(input)), tempDir: tempDirOf('own-temp') };
      },
    });
    const chat = openHere();
    const seen: string[] = [];
    w.adapter.shapeBehaviour = async (turn) => {
      const own = await waitFor(
        () => getConversation(w.state.db, chat.conversationId).providerSessionId ?? undefined,
      );
      const read = (file: string): string =>
        turn.spec.preToolUse({ toolName: 'Read', input: { file_path: file } }).decision;
      const saved = (id: string): string =>
        join(
          turn.spec.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude'),
          `projects/-repo/${id}/tool-results/a.txt`,
        );
      const output = (temp: string, id: string): string =>
        join(
          tempDirOf(temp),
          `claude-${String(process.getuid?.())}`,
          turn.spec.cwd.replace(/[^a-zA-Z0-9]/g, '-'),
          id,
          'tasks/b1.output',
        );
      seen.push(read(saved(own)), read(saved('another-session')));
      seen.push(read(output('own-temp', own)), read(output('other-temp', 'another-session')));
      return { text: 'Done.' };
    };
    say(chat, 'read it back');
    await w.engine.settled(chat.conversationId);
    expect(seen).toEqual(['allow', 'deny', 'allow', 'deny']);
  });
});
