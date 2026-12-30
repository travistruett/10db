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
// judge can't answer. The project's Allow localhost and Notes Folder, which a session's sandbox is made with,
// follow the same way.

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

describe('a project setting changed between two messages', () => {
  let notes: { readonly folder: string } | null;
  const nameNotes = (named: boolean): void => {
    notes = named ? { folder: '/notes' } : null;
  };
  const closeLocalhost = (closed: boolean): void => {
    w.state.write((ctx) => patchProject(ctx, w.project.id, { sandboxLoopback: !closed }));
  };

  it.each([
    { setting: 'Allow localhost', set: closeLocalhost, fullAccess: false, opened: [1, 1, 2, 2, 3] },
    { setting: 'Notes Folder', set: nameNotes, fullAccess: false, opened: [1, 1, 2, 2, 3] },
    // It writes anywhere already, so its session was made with no notes folder and goes on.
    { setting: 'Notes Folder', set: nameNotes, fullAccess: true, opened: [1, 1, 1, 1, 1] },
  ])(
    'opens the next turn in a session made with $setting as it stands, Full access $fullAccess',
    async ({ set, fullAccess, opened }) => {
      w = chatWorld({ prepare: () => Promise.resolve(SANDBOXED), notesFolder: () => notes });
      const chat = w.open();
      if (fullAccess) await w.chat.patch(chat.id, { fullAccess });
      const sessions: number[] = [];
      for (const value of [false, false, true, true, false]) {
        set(value);
        w.chat.send(
          chat.conversationId,
          { text: 'go on', mentions: [], pictures: [] },
          Answerer.Builder,
        );
        await w.engine.settled(chat.conversationId);
        sessions.push(w.adapter.shapeSessions.length);
      }
      expect(sessions).toEqual(opened);
    },
  );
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
