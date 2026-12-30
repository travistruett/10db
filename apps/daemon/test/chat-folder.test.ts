import {
  AccountKind,
  Answerer,
  ConversationItemKind,
  InboxKind,
  mintId,
  parseItemBody,
  ChatId,
  PermissionChoice,
  type ChatDto,
  type InboxItemDto,
} from '@10db/contracts';
import { getChat, getConversation, listInbox, listItems, setChatWork } from '@10db/db';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Judge } from '../src/judge';
import type { ToolDecision } from '../src/sessions';
import { judgeHookCall } from '../src/sessions/codex-guard';
import { brokerPrepare } from './broker-prepare';
import { chatWorld, type ChatWorld } from './chat-world';
import { testDir, waitFor, writeIn } from './fixtures';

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

describe('a command outside the sandbox in a session that has only read', () => {
  it('asks about the command alone, and a yes holds the checkout until the turn ends', async () => {
    w = chatWorld({ prepare: brokerPrepare(() => w) });
    const chat = w.open();
    const place = () => getChat(w.state.db, ChatId.parse(chat.id)).workPlace;
    const seen: unknown[] = [];
    w.adapter.shapeBehaviour = async (turn) => {
      if (turn.message.includes('next')) {
        // The agent goes on by itself, so this turn may begin a moment before 10db has settled the last one.
        await waitFor(() => !w.folderHold.holdsTurn(chat.id));
        seen.push('free in the next turn');
        return { text: 'Done.' };
      }
      const pending = turn.spec.canUseTool(outsideTest());
      const card = await waitFor(() => openCards()[0]);
      seen.push([openCards().length, card.kind, w.folderHold.holdsTurn(chat.id)]);
      // Waits for this turn, and begins the next with no idle state between them.
      say(chat, 'next');
      w.inbox.answer(card.id, { choice: PermissionChoice.AllowOnce });
      const { behavior } = await pending;
      seen.push([behavior, w.folderHold.holdsTurn(chat.id), place()]);
      return { text: 'Done.' };
    };
    say(chat, 'list the open pull requests');
    await w.engine.settled(chat.conversationId);
    expect(seen).toEqual([
      [1, InboxKind.Permission, false],
      ['allow', true, null],
      'free in the next turn',
    ]);
    expect(w.folderHold.holders(w.project.id)).toEqual([]);
  });

  it('does not run when something took the checkout while its card waited', async () => {
    w = chatWorld({ prepare: brokerPrepare(() => w) });
    const chat = w.open();
    let decision: ToolDecision | undefined;
    w.adapter.shapeBehaviour = async (turn) => {
      const pending = turn.spec.canUseTool(outsideTest());
      const card = await waitFor(() => openCards()[0]);
      const reserved = w.folderHold.reserveGit(w.project.id, 'merging a task');
      expect(reserved).toMatchObject({ reserved: true });
      w.inbox.answer(card.id, { choice: PermissionChoice.AllowOnce });
      decision = await pending;
      return { text: 'Done.' };
    };
    say(chat, 'list the open pull requests');
    await w.engine.settled(chat.conversationId);
    expect(decision?.behavior).toBe('deny');
    expect(JSON.stringify(decision)).toContain('merging a task');
    expect(w.folderHold.holdsTurn(chat.id)).toBe(false);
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

describe('a Codex session’s patch that takes a note away', () => {
  it('goes to 10db’s judge, and is refused when the judge can’t answer', async () => {
    const dir = testDir('chat-notes');
    const checkout = join(dir, 'checkout');
    const notes = join(dir, 'notes');
    mkdirSync(checkout);
    writeIn(notes, 'plan.md', 'a\n');
    const read: unknown[] = [];
    let down = false;
    const judge: Judge = {
      off: false,
      ready: () => Promise.resolve(true),
      choose: () => Promise.reject(new Error('nothing here is a choice')),
      assess: ({ state, questions }) => {
        read.push(state['call']);
        const callId = mintId('JudgeCall');
        return Promise.resolve(
          down
            ? { kind: 'fallback', reason: 'error', detail: 'down', callId }
            : {
                kind: 'answered',
                // No limit is crossed.
                probabilities: Object.fromEntries(Object.keys(questions).map((id) => [id, 0])),
                floor: 0.9,
                model: 'fake',
                latencyMs: 1,
                costUsd: null,
                callId,
              },
        );
      },
    };
    w = chatWorld({ checkout, notesFolder: () => ({ folder: notes }), judge: () => judge });
    w.launchOn(AccountKind.CodexSignin);
    const chat = w.open();
    const ran: boolean[] = [];
    w.adapter.shapeBehaviour = async (turn) => {
      const patch = async (id: string, hunk: string): Promise<void> => {
        const hook = {
          tool_name: 'apply_patch',
          tool_input: { command: `*** Begin Patch\n${hunk}\n*** End Patch` },
          tool_use_id: id,
          cwd: checkout,
        };
        ran.push((await judgeHookCall(turn.spec, hook, turn.signal)).allow);
      };
      await patch('tool-1', `*** Delete File: ${notes}/plan.md`);
      down = true;
      await patch('tool-2', `*** Update File: ${notes}/plan.md\n*** Move to: ${notes}/old.md`);
      return { text: 'Done.' };
    };
    say(chat, 'clear out the old plan');
    await w.engine.settled(chat.conversationId);
    expect(read).toMatchObject([{ patch: 'deletes the file' }, { patch: 'moves the file' }]);
    expect(ran).toEqual([true, false]);
  });
});
