import { AccountKind, Answerer, BrowserToolName } from '@10db/contracts';
import { patchProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createJudge } from '../src/judge';
import { silentLogger } from '../src/log';
import { EMPTY_SETUP } from '../src/sandbox';
import type { ShapePrepared } from '../src/shape';
import { chatWorld, type ChatWorld } from './chat-world';
import { laneSandboxSpec } from '../src/sessions/claude-test-support';

// Full access switched during a turn is stored at once and takes effect with the next turn, on a real store,
// the explore engine and the fake adapter. And what a session opened with it lets the browser do when 10db's
// judge can't answer. The project's Allow localhost, which a session's sandbox is made with, follows the same way.

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

describe('Full access switched during a turn', () => {
  it('leaves the running turn as it was and opens the next turn with the last choice', async () => {
    w = chatWorld();
    const chat = w.open();
    const { started, release } = w.holdNextTurn();
    w.chat.send(chat.conversationId, { text: 'one', mentions: [], pictures: [] }, Answerer.Builder);
    await started;
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess ?? false).toBe(false);

    const on = await w.chat.patch(chat.id, { fullAccess: true });
    expect(on.fullAccess).toBe(true);
    expect(on.fullAccessPending).toBe(true);
    // The session that runs the turn is the one it opened with.
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess ?? false).toBe(false);

    // Back to what the running turn has: nothing waits. Then on again.
    expect((await w.chat.patch(chat.id, { fullAccess: false })).fullAccessPending).toBe(false);
    expect((await w.chat.patch(chat.id, { fullAccess: true })).fullAccessPending).toBe(true);

    // The next message, queued behind the running turn, starts the turn that has the new access.
    w.chat.send(chat.conversationId, { text: 'two', mentions: [], pictures: [] }, Answerer.Builder);
    release();
    await w.engine.settled(chat.conversationId);
    expect(w.chat.get(chat.id).fullAccessPending).toBe(false);
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess).toBe(true);
    // The queued turn began as any turn does, so a reading chat now works Here.
    expect(w.chat.get(chat.id).work?.place).toBe('here');
  });

  it('leaves a turn that is still starting with the access it was given', async () => {
    w = chatWorld();
    const chat = w.open();
    // The turn is `starting` the moment the message is sent: its session is not launched yet.
    w.chat.send(chat.conversationId, { text: 'one', mentions: [], pictures: [] }, Answerer.Builder);
    expect(w.engine.openLaunch(chat.conversationId)).toBeNull();

    const on = await w.chat.patch(chat.id, { fullAccess: true });
    expect(on.fullAccess).toBe(true);
    expect(on.fullAccessPending).toBe(true);

    await w.engine.settled(chat.conversationId);
    // The turn that was starting ran sandboxed; the switch waits for the next message.
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess ?? false).toBe(false);
    expect(w.chat.get(chat.id).fullAccessPending).toBe(true);

    w.chat.send(chat.conversationId, { text: 'two', mentions: [], pictures: [] }, Answerer.Builder);
    await w.engine.settled(chat.conversationId);
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess).toBe(true);
    expect(w.chat.get(chat.id).fullAccessPending).toBe(false);
  });
});

/** A session's sandbox as far as the hooks read it: that there is one. The fake adapter runs no command in it. */
const SANDBOXED: ShapePrepared = {
  sandbox: laneSandboxSpec(),
  openReads: null,
  projectMcpServers: {},
  yourMcpServers: {},
  note: null,
  credentialsExpireAt: null,
  instructions: null,
  setup: EMPTY_SETUP,
  canUseTool: () => Promise.resolve({ behavior: 'allow' }),
  trackProcesses: () => undefined,
  markOwn: () => undefined,
  endJobs: () => Promise.resolve(),
  release: () => Promise.resolve(),
};

describe('the project’s Allow localhost switched between two messages', () => {
  it('opens the next turn in a sandbox made with it as it stands', async () => {
    w = chatWorld({ prepare: () => Promise.resolve(SANDBOXED) });
    const chat = w.open();
    const send = async (text: string): Promise<void> => {
      w.chat.send(chat.conversationId, { text, mentions: [], pictures: [] }, Answerer.Builder);
      await w.engine.settled(chat.conversationId);
    };
    const opened: number[] = [];
    for (const sandboxLoopback of [true, true, false]) {
      w.state.write((ctx) => patchProject(ctx, w.project.id, { sandboxLoopback }));
      await send('go on');
      opened.push(w.adapter.shapeSessions.length);
    }
    expect(opened).toEqual([1, 1, 2]);
  });
});

describe("a Codex chat's browser while 10db's judge can't answer", () => {
  it.each([
    { fullAccess: true, judged: 'ask' },
    { fullAccess: false, judged: 'allow' },
  ])('with Full access $fullAccess, opening and acting $judged', async ({ fullAccess, judged }) => {
    let asked = 0;
    w = chatWorld({
      judge: ({ state, clock }) =>
        createJudge({
          state,
          clock,
          fetch: () => {
            asked += 1;
            return Promise.reject(new Error('the judge is down'));
          },
          readCredential: () => Promise.resolve({ kind: 'openrouter', key: 'router-key-0123' }),
          decisionModelIds: () => new Set(['typesafe/jev-1.13']),
          off: false,
          logger: silentLogger,
        }),
    });
    w.launchOn(AccountKind.CodexSignin);
    const chat = w.open();
    if (fullAccess) await w.chat.patch(chat.id, { fullAccess });
    const { started, release } = w.holdNextTurn();
    w.chat.send(chat.conversationId, { text: 'one', mentions: [], pictures: [] }, Answerer.Builder);
    await started;

    const spec = w.adapter.shapeSessions[0]?.spec;
    const decided: Record<string, string | undefined> = {};
    for (const name of Object.values(BrowserToolName)) {
      const call = { toolName: `mcp__10db__${name}`, input: {} };
      // The guard leaves the call open, so the session's judge is what answers it.
      expect(spec?.preToolUse(call)).toEqual({ decision: 'allow' });
      const verdict = await spec?.judgeCall?.({
        ...call,
        toolUseId: null,
        signal: new AbortController().signal,
        hunk: null,
      });
      decided[name] = verdict?.decision;
    }
    release();
    await w.engine.settled(chat.conversationId);

    expect(decided).toEqual(
      Object.fromEntries(
        Object.values(BrowserToolName).map((name) => [
          name,
          name === BrowserToolName.Open || name === BrowserToolName.Act ? judged : 'allow',
        ]),
      ),
    );
    // Only a Full access chat's call is put to a model at all.
    expect(asked > 0).toBe(fullAccess);
  });
});
