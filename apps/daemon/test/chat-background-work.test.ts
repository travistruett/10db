import { join } from 'node:path';
import { Answerer, ConversationState, type ChatDto } from '@10db/contracts';
import { setChatWork } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { BACKGROUND_POLL_MS, COMMANDS_KEPT_MS, JOBS_STOP_DEADLINE_MS } from '../src/chat/hooks';
import { IDLE_MS } from '../src/conversation/explore-engine';
import type { SessionEvent } from '../src/sessions';
import { brokerPrepare } from './broker-prepare';
import { chatWorld, type ChatWorld } from './chat-world';
import { tempDir, waitFor } from './fixtures';

// What a turn leaves running goes on after it, as in Claude Code, on a real store, the explore engine and the
// fake adapter: the chat keeps what that work needs, and the turn the agent takes when it ends is a turn.

let w: ChatWorld;
const cleanups: ReturnType<typeof tempDir>[] = [];
afterEach(async () => {
  await w.close();
  for (const dir of cleanups.splice(0)) dir.cleanup();
});

type Turn = Parameters<ChatWorld['adapter']['shapeBehaviour']>[0];

/** A turn the agent ran on its own, on a notice that background work ended. */
const ownTurnEnded: SessionEvent = {
  type: 'turn_complete',
  own: true,
  inputTokens: 0,
  outputTokens: 0,
  cachedTokens: 0,
  cacheWriteTokens: 0,
  calls: 0,
  costUsd: 0,
};
const running = (kind: 'local_agent' | 'local_bash'): SessionEvent => ({
  type: 'background_tasks',
  tasks: [{ id: 'job', description: 'the job', kind }],
});
const NONE_RUNNING: SessionEvent = { type: 'background_tasks', tasks: [] };

const say = (chat: ChatDto, text: string) =>
  w.chat.send(chat.conversationId, { text, mentions: [], pictures: [] }, Answerer.Builder);
const stateOf = (chat: ChatDto) => w.engine.view(chat.conversationId).state;
const jobsOf = (chat: ChatDto) => w.engine.view(chat.conversationId).backgroundTasks;

/** Moves the clock, and lets what its timers settled run. */
async function pass(ms: number): Promise<void> {
  w.clock.advance(ms);
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

interface Kind {
  readonly name: string;
  readonly place: 'here' | 'branch';
  readonly fullAccess: boolean;
}
const SANDBOXED_HERE: Kind = { name: 'sandboxed Here', place: 'here', fullAccess: false };
const SANDBOXED_BRANCH: Kind = {
  name: 'sandboxed on a branch',
  place: 'branch',
  fullAccess: false,
};
const FULL_ACCESS: Kind = { name: 'with Full access', place: 'here', fullAccess: true };

/** A chat of a kind whose first turn has ended, leaving a background task of `left` running. */
async function leftRunning(
  kind: Kind,
  left: 'local_agent' | 'local_bash',
  inTurn: (chat: ChatDto) => Promise<unknown> = () => Promise.resolve(),
) {
  const checkout = tempDir('checkout');
  const tree = tempDir('tree');
  cleanups.push(checkout, tree);
  w = chatWorld({ checkout: checkout.path, prepare: brokerPrepare(() => w) });
  const chat = w.open();
  const branch = { place: 'branch', worktreePath: tree.path, branch: 'x' } as const;
  w.state.write((ctx) =>
    setChatWork(ctx, chat.id, null, kind.place === 'branch' ? branch : { place: 'here' }),
  );
  if (kind.fullAccess) await w.chat.patch(chat.id, { fullAccess: true });
  const turns: Turn[] = [];
  let during = '';
  /** Whether the session may edit a file where it works, as the call of an agent it started or as its own. */
  const edits = (turn: Turn, agentId?: string): string => {
    const file_path = join(kind.place === 'branch' ? tree.path : checkout.path, 'a.txt');
    return turn.guard({ toolName: 'Edit', input: { file_path }, agentId }).decision;
  };
  w.adapter.shapeBehaviour = async (turn) => {
    turns.push(turn);
    during = edits(turn);
    turn.emit(running(left));
    await inTurn(chat);
    return { text: 'Started it.' };
  };
  say(chat, 'start it');
  await w.engine.settled(chat.conversationId);
  const [turn] = turns;
  if (turn === undefined) throw new Error('no turn ran');
  expect(during).toBe('allow');
  return { chat, turn, edits };
}

describe('a subagent a turn left running', () => {
  it.each([SANDBOXED_HERE, SANDBOXED_BRANCH, FULL_ACCESS])(
    'works on to its end $name, and its session takes a turn on it',
    async (kind) => {
      const { chat, turn, edits } = await leftRunning(kind, 'local_agent');
      const holds = kind.place === 'here';
      // Past what an idle session and a job told to stop are given.
      await pass(IDLE_MS + JOBS_STOP_DEADLINE_MS);
      expect(stateOf(chat)).toBe(ConversationState.IdleWarm);
      expect(edits(turn, 'agent-1')).toBe('allow');
      expect(w.folderHold.holdsTurn(chat.id)).toBe(holds);

      turn.emit(NONE_RUNNING);
      turn.emit({ type: 'started', providerSessionId: 'p', pid: null });
      await waitFor(() => stateOf(chat) === ConversationState.Running);
      await pass(2 * BACKGROUND_POLL_MS);
      expect(edits(turn)).toBe('allow');

      turn.emit(ownTurnEnded);
      await w.engine.settled(chat.conversationId);
      await pass(0);
      expect(stateOf(chat)).toBe(ConversationState.IdleWarm);
      expect(edits(turn)).toBe('deny');
      expect(w.folderHold.holdsTurn(chat.id)).toBe(false);
    },
  );

  it('gives the folder back as soon as the builder stops it', async () => {
    const { chat, turn, edits } = await leftRunning(SANDBOXED_HERE, 'local_agent');
    expect(w.folderHold.holdsTurn(chat.id)).toBe(true);

    await w.engine.stopSubagent(chat.conversationId, 'job');
    await waitFor(() => jobsOf(chat).length === 0);
    // The chat finds nothing left on its next poll, and looks once more before it lets go.
    await pass(BACKGROUND_POLL_MS);
    await pass(BACKGROUND_POLL_MS);

    expect(w.folderHold.holdsTurn(chat.id)).toBe(false);
    expect(stateOf(chat)).toBe(ConversationState.IdleWarm);
    expect(edits(turn)).toBe('deny');
  });
});

describe('a command a turn left running', () => {
  it.each([
    { ...SANDBOXED_HERE, keepsFolder: true, closesAfter: IDLE_MS },
    { ...SANDBOXED_BRANCH, keepsFolder: false, closesAfter: COMMANDS_KEPT_MS },
    { ...FULL_ACCESS, keepsFolder: false, closesAfter: COMMANDS_KEPT_MS },
  ])(
    'goes on $name, and never keeps the folder past an idle session',
    async ({ keepsFolder, closesAfter, ...kind }) => {
      const { chat } = await leftRunning(kind, 'local_bash');
      await pass(closesAfter - 1);
      expect(jobsOf(chat)).toHaveLength(1);
      expect(w.folderHold.holdsTurn(chat.id)).toBe(keepsFolder);
      await pass(IDLE_MS);
      await pass(BACKGROUND_POLL_MS);
      expect(stateOf(chat)).toBe(ConversationState.IdleCold);
      expect(w.folderHold.holdsTurn(chat.id)).toBe(false);
    },
  );
});

describe('a turn the agent begins while 10db has the folder', () => {
  it('writes nothing until the folder is free, then holds it, as the open session needs it', async () => {
    const { chat, turn, edits } = await leftRunning(
      { ...FULL_ACCESS, place: 'branch' },
      'local_bash',
      // What a chat is switched to is for its next session: this one goes on with no sandbox.
      (open) => w.chat.patch(open.id, { fullAccess: false }),
    );
    await pass(BACKGROUND_POLL_MS);
    const git = w.folderHold.reserveGit(chat.projectId, 'a merge');
    if (!git.reserved) throw new Error('the folder was not free');
    turn.emit(NONE_RUNNING);
    turn.emit({ type: 'started', providerSessionId: 'p', pid: null });
    await waitFor(() => stateOf(chat) === ConversationState.Running);
    expect(edits(turn)).toBe('deny');

    w.folderHold.releaseGit(git.token);
    expect(edits(turn)).toBe('allow');
    expect(w.folderHold.holdsTurn(chat.id)).toBe(true);
  });
});

describe('the turn a resumed session takes on work its last process was closed with', () => {
  it('does not end the turn the builder’s message started', async () => {
    const { chat, edits } = await leftRunning(FULL_ACCESS, 'local_bash');
    await pass(COMMANDS_KEPT_MS + IDLE_MS);
    const seen: { state: ConversationState | null; verdict: string }[] = [];
    w.adapter.shapeBehaviour = async (turn) => {
      turn.emit(ownTurnEnded);
      await pass(BACKGROUND_POLL_MS);
      seen.push({ state: stateOf(chat), verdict: edits(turn) });
      return { text: 'Here is where it got to.' };
    };
    say(chat, 'how far did it get?');
    await w.engine.settled(chat.conversationId);
    expect(seen).toEqual([{ state: ConversationState.Running, verdict: 'allow' }]);
  });
});
