import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Answerer, ConversationItemKind, WorkPlace, type ChatDto } from '@10db/contracts';
import { getChat, listItems } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatMoveDeps } from '../src/chat';
import { takeHeldEdits } from '../src/chat/last-choice';
import type { SessionEvent } from '../src/sessions';
import { chatWorld, type ChatWorld } from './chat-world';
import { tempDir } from './fixtures';

// A session whose first edit asks where the work happens while its subagent still reads, on a real store, the
// explore engine and the fake adapter: the answer restarts the session, which must lose neither.

let w: ChatWorld;
let folder: ReturnType<typeof tempDir>;
afterEach(async () => {
  await w.close();
  folder.cleanup();
});

/** A checkout holding one file, and a move whose new worktree holds a copy of it. */
function world(): { checkout: string; worktree: string } {
  folder = tempDir('chat-move');
  const checkout = join(folder.path, 'checkout');
  const worktree = join(folder.path, 'worktree');
  mkdirSync(checkout);
  writeFileSync(join(checkout, 'notes.md'), 'one\n');
  const move: ChatMoveDeps = {
    signal: new AbortController().signal,
    pick: () => Promise.resolve({ branch: 'tendb/notes', path: worktree }),
    pathFor: () => Promise.resolve(worktree),
    cut: () => {
      mkdirSync(worktree);
      copyFileSync(join(checkout, 'notes.md'), join(worktree, 'notes.md'));
      return Promise.resolve({ baseHead: '0123456789abcdef', from: 'main' });
    },
    behind: () => Promise.resolve(0),
  };
  w = chatWorld({ checkout, project: { repoPath: checkout }, move });
  return { checkout, worktree };
}

/**
 * A first turn that starts a subagent and tries an edit, which 10db refuses to ask where the work happens. The
 * turn then ends by itself, or with `inFlight` goes on until it is stopped.
 */
async function askedWhileReading(
  checkout: string,
  inFlight = false,
): Promise<{ chat: ChatDto; emit: (event: SessionEvent) => void }> {
  let emit: (event: SessionEvent) => void = () => undefined;
  w.adapter.shapeBehaviour = async (turn) => {
    w.adapter.shapeBehaviour = () => Promise.resolve({ text: 'Done.' });
    emit = (event) => {
      turn.emit(event);
    };
    turn.emit({
      type: 'background_tasks',
      tasks: [{ id: 'sub-1', description: 'Research the docs', kind: 'local_agent' }],
    });
    turn.guard({
      toolName: 'Edit',
      input: { file_path: join(checkout, 'notes.md'), old_string: 'one', new_string: 'two' },
    });
    // The turn goes on past the refused edit, as an agent's does: a stop for the question would land in it, and
    // an interrupt ends the subagent.
    for (let hop = 0; hop < 2; hop += 1) await new Promise((resolve) => setImmediate(resolve));
    if (inFlight)
      await new Promise((resolve) => {
        turn.signal.addEventListener('abort', resolve);
      });
    return turn.signal.aborted ? {} : { text: 'Waiting.' };
  };
  const chat = w.open();
  w.chat.send(
    chat.conversationId,
    { text: 'Rewrite the notes', mentions: [], pictures: [] },
    Answerer.Builder,
  );
  if (!inFlight) await w.engine.settled(chat.conversationId);
  await expect
    .poll(() => getChat(w.state.db, chat.id).workPlace, { timeout: 20_000 })
    .toBe(WorkPlace.Choosing);
  return { chat, emit };
}

const notices = (chat: ChatDto): string =>
  JSON.stringify(
    listItems(w.state.db, chat.conversationId, {}).filter(
      (item) => item.kind === ConversationItemKind.Notice,
    ),
  );
const startedWith = (session: number): string =>
  w.adapter.shapeSessions[session]?.spec.prompt ?? '';

const STOPPED = 'stopped these subagents before they finished: Research the docs';

/** The builder chooses a new branch, the move waits for the subagent, and the session starts again there. */
async function movedToBranch(chat: ChatDto, emit: (event: SessionEvent) => void): Promise<void> {
  await w.work.choose(chat.id, 'branch', Answerer.Builder);
  await expect
    .poll(() => notices(chat), { timeout: 20_000 })
    .toContain('Waiting for a subagent to finish before moving: Research the docs.');
  // The subagent finishes, and the agent's turn on its report ends.
  emit({ type: 'background_tasks', tasks: [] });
  emit({
    type: 'turn_complete',
    inputTokens: 1,
    outputTokens: 1,
    cachedTokens: 0,
    cacheWriteTokens: 0,
    calls: 2,
    costUsd: 0,
  });
  await w.work.finishMoves();
  await w.engine.settled(chat.conversationId);
  expect(getChat(w.state.db, chat.id).workPlace).toBe(WorkPlace.Branch);
}

describe('a session that moves while its subagent reads', () => {
  it('waits for the report before it moves to the new branch, and makes the refused edit there', async () => {
    const { checkout, worktree } = world();
    const { chat, emit } = await askedWhileReading(checkout);

    await movedToBranch(chat, emit);

    expect(notices(chat)).not.toContain('which stopped');
    expect(readFileSync(join(worktree, 'notes.md'), 'utf8')).toBe('two\n');
    expect(readFileSync(join(checkout, 'notes.md'), 'utf8')).toBe('one\n');
    expect(startedWith(1)).toContain('10db made your change to notes.md');
    expect(startedWith(1)).not.toContain(STOPPED);
  });

  it('leaves the refused edit to the agent when a restart finds 10db may have made it already', async () => {
    const { checkout, worktree } = world();
    const { chat, emit } = await askedWhileReading(checkout);
    // A daemon that stopped while it made the edit had taken it, so the move its restart runs finds it taken.
    w.state.write((ctx) => takeHeldEdits(ctx, chat.id));

    await movedToBranch(chat, emit);

    expect(readFileSync(join(worktree, 'notes.md'), 'utf8')).toBe('one\n');
    expect(notices(chat)).not.toContain('10db made the waiting change');
    expect(startedWith(1)).toContain(
      'may have made part of it. Read notes.md and make your change there only where it is missing.',
    );
  });

  it('names a subagent its stop or its close ends, and tells the next session once it may start it again', async () => {
    const { checkout } = world();
    const { chat } = await askedWhileReading(checkout, true);
    // The session that follows starts a subagent of its own, which still reads when that session closes.
    w.adapter.shapeBehaviour = (turn) => {
      w.adapter.shapeBehaviour = () => Promise.resolve({ text: 'Done.' });
      turn.emit({
        type: 'background_tasks',
        tasks: [{ id: 'sub-2', description: 'Research again', kind: 'local_agent' }],
      });
      return Promise.resolve({ text: 'Started it again.' });
    };

    // Your checkout stops the turn, which ends its subagent, and restarts the session on the profile that can write.
    await w.work.choose(chat.id, 'here', Answerer.Builder);
    await w.engine.settled(chat.conversationId);
    expect(notices(chat)).toContain(
      '10db stopped the turn, which stopped a background job: Research the docs. The agent may start a subagent again.',
    );
    expect(startedWith(1)).toContain(STOPPED);

    // A close names what it stops too, and each is said once: a later start repeats none.
    await w.engine.relocate(chat.conversationId);
    expect(notices(chat)).toContain(
      'The session closed, which stopped a background job: Research again.',
    );
    w.chat.send(
      chat.conversationId,
      { text: 'And then?', mentions: [], pictures: [] },
      Answerer.Builder,
    );
    await w.engine.settled(chat.conversationId);
    expect(w.adapter.shapeSessions).toHaveLength(3);
    expect(startedWith(2)).toContain(
      'stopped these subagents before they finished: Research again',
    );
    expect(startedWith(2)).not.toContain(STOPPED);
  });
});
