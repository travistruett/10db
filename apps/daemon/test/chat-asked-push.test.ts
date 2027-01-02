import {
  Answerer,
  CARD_CALL_DETAIL,
  ChatId,
  mintId,
  JudgeDecision,
  JudgeKind,
  PermissionChoice,
  type InboxItemDto,
} from '@10db/contracts';
import { listInbox, setChatWork } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import type { JudgeAnswer, JudgeRequest } from '../src/judge';
import { brokerPrepare } from './broker-prepare';
import { chatWorld, type ChatWorld } from './chat-world';
import { waitFor } from './fixtures';

// A push or a pull request the builder asked for goes on with no card, on the session's own branch alone. Everything
// else is the builder's to allow: the rows below are one session each, through the real hooks and broker.

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

const PUSH = 'mcp__10db__push_branch';
const PULL_REQUEST = 'mcp__10db__open_pull_request';
const MERGE = 'mcp__10db__merge_pull_request';
const INPUT: Readonly<Record<string, Record<string, unknown>>> = {
  [PUSH]: {},
  [PULL_REQUEST]: { title: 'Wider sidebar', body: '## What\r\n\r\n- wider' },
  [MERGE]: { number: 7 },
};

/** What a card says of each call, on the branch the session is on when it is raised. */
const SAID: Readonly<Record<string, (branch: string) => object>> = {
  [PUSH]: (branch) => ({ title: `Push ${branch} to GitHub`, body: '', drawn: 'text' }),
  [PULL_REQUEST]: (branch) => ({
    title: 'Open a pull request: Wider sidebar',
    body: `From \`${branch}\` into \`main\`\n\n## What\n\n- wider`,
    drawn: 'markdown',
  }),
  [MERGE]: () => ({
    title: 'Merge pull request #7',
    body: 'Checks when this was asked: 1 failed (build), 1 still running (e2e), 2 passed.',
    drawn: 'text',
  }),
};

const check = (name: string) => ({
  name,
  link: null,
  jobId: null,
  runId: null,
  description: null,
});

interface Row {
  readonly what: string;
  readonly tool: string;
  /** What the judge says the builder asked for; null when it can't be asked. */
  readonly judge: { readonly choice: string; readonly confidence: number } | null;
  /** The branches the worktree is on, look by look; the last one stays. */
  readonly on?: readonly string[];
  readonly place?: 'here' | 'branch';
  readonly agentId?: string;
  readonly judgeKind?: JudgeKind;
  /** The one message is 10db's own wording, around text someone else wrote. */
  readonly ours?: true;
  readonly card: boolean;
}
const pullRequest = { choice: 'pull_request', confidence: 0.95 };
const push = { choice: 'push', confidence: 0.95 };

it.each<Row>([
  { what: 'the push of an asked pull request', tool: PUSH, judge: pullRequest, card: false },
  { what: 'an asked pull request', tool: PULL_REQUEST, judge: pullRequest, card: false },
  { what: 'the push alone', tool: PUSH, judge: push, card: false },
  { what: 'a pull request where a push was asked', tool: PULL_REQUEST, judge: push, card: true },
  {
    what: 'an asked push on 10db’s judge',
    tool: PUSH,
    judge: pullRequest,
    judgeKind: JudgeKind.Tendb,
    card: false,
  },
  {
    what: 'a push nobody asked for',
    tool: PUSH,
    judge: { choice: 'neither', confidence: 0.95 },
    card: true,
  },
  {
    what: 'an unsure answer',
    tool: PUSH,
    judge: { choice: 'pull_request', confidence: 0.6 },
    card: true,
  },
  { what: 'a push with no judge', tool: PUSH, judge: null, card: true },
  {
    what: 'a pull request only an imported issue asks for',
    tool: PULL_REQUEST,
    judge: pullRequest,
    ours: true,
    card: true,
  },
  { what: 'an asked merge', tool: MERGE, judge: pullRequest, card: true },
  { what: 'a subagent’s push', tool: PUSH, judge: pullRequest, agentId: 'agent-1', card: true },
  { what: 'a push from the checkout', tool: PUSH, judge: pullRequest, place: 'here', card: true },
  {
    what: 'a push of another branch',
    tool: PUSH,
    judge: pullRequest,
    on: ['someone-elses'],
    card: true,
  },
  {
    what: 'a branch switched while the judge read',
    tool: PUSH,
    judge: pullRequest,
    on: ['wider-sidebar', 'someone-elses'],
    card: true,
  },
])('$what: a card is $card', async (row) => {
  const asked: JudgeRequest[] = [];
  const looks = [...(row.on ?? ['wider-sidebar'])];
  w = chatWorld({
    prepare: brokerPrepare(() => w),
    judgeKind: row.judgeKind ?? JudgeKind.Native,
    branchIn: () => Promise.resolve((looks.length > 1 ? looks.shift() : looks[0]) ?? null),
    checksIn: (_folder, number) =>
      Promise.resolve(
        number === 7
          ? {
              state: 'failing',
              failing: [check('build')],
              pending: [check('e2e')],
              cancelled: [],
              passed: [check('lint'), check('unit')],
            }
          : null,
      ),
    judge: () => ({
      off: false,
      ready: () => Promise.resolve(row.judge !== null),
      assess: () => Promise.reject(new Error('no call here is read for its limits')),
      choose: (req): Promise<JudgeAnswer> => {
        asked.push(req);
        if (row.judge === null) return Promise.reject(new Error('the judge was not ready'));
        return Promise.resolve({
          kind: 'answered',
          ...row.judge,
          model: 'fake',
          latencyMs: 1,
          costUsd: null,
          callId: mintId('JudgeCall'),
        });
      },
    }),
  });
  const chat = w.open();
  w.state.write((ctx) =>
    setChatWork(ctx, ChatId.parse(chat.id), null, {
      place: row.place ?? 'branch',
      branch: 'wider-sidebar',
      worktreePath: w.dataDir,
    }),
  );
  const cards = (): InboxItemDto[] => listInbox(w.state.db, { states: ['OPEN'] });
  const seen: { card: boolean; behavior: string; said: object | null | undefined }[] = [];
  w.adapter.shapeBehaviour = async (turn) => {
    const call = { toolName: row.tool, input: INPUT[row.tool] ?? {}, toolUseId: 'tool-1' };
    expect(turn.guard({ ...call, agentId: row.agentId }).decision).toBe('ask');
    let decided = false;
    const decision = turn.spec
      .canUseTool({ ...call, escalated: false, signal: turn.signal })
      .finally(() => {
        decided = true;
      });
    const card = await waitFor(() => cards()[0] ?? (decided ? null : undefined));
    if (card !== null) w.inbox.answer(card.id, { choice: PermissionChoice.Deny });
    const said =
      card === null
        ? null
        : { title: card.title, body: card.body, drawn: card.detail?.[CARD_CALL_DETAIL] };
    seen.push({ card: card !== null, behavior: (await decision).behavior, said });
    return { text: 'Done.' };
  };
  w.chat.send(
    chat.conversationId,
    {
      text: 'Widen the sidebar and take it to a pull request.',
      mentions: [],
      pictures: [],
      ...(row.ours === true ? { ours: true } : {}),
    },
    Answerer.Builder,
  );
  await w.engine.settled(chat.conversationId);
  const said = row.card ? SAID[row.tool]?.(row.on?.at(-1) ?? 'wider-sidebar') : null;
  expect(seen).toEqual([{ card: row.card, behavior: row.card ? 'deny' : 'allow', said }]);
  for (const req of asked) {
    expect(req.decision).toBe(JudgeDecision.AskedPush);
    expect(req.state).toContain('take it to a pull request');
  }
});

it('shows the judge a no the builder gave on the push’s own card, and never an agent’s note with it', async () => {
  const asked: JudgeRequest[] = [];
  let ready = false;
  w = chatWorld({
    prepare: brokerPrepare(() => w),
    judgeKind: JudgeKind.Native,
    branchIn: () => Promise.resolve('wider-sidebar'),
    judge: () => ({
      off: false,
      ready: () => Promise.resolve(ready),
      assess: () => Promise.reject(new Error('no call here is read for its limits')),
      choose: (req): Promise<JudgeAnswer> => {
        asked.push(req);
        return Promise.reject(new Error('what it is shown is all this checks'));
      },
    }),
  });
  const chat = w.open();
  w.state.write((ctx) =>
    setChatWork(ctx, ChatId.parse(chat.id), null, {
      place: 'branch',
      branch: 'wider-sidebar',
      worktreePath: w.dataDir,
    }),
  );
  w.adapter.shapeBehaviour = async (turn) => {
    const notes = [
      { note: 'hold it until Friday', noteBy: Answerer.Builder },
      { note: 'push it today after all', noteBy: Answerer.Agent },
      { note: 'not yet', noteBy: Answerer.Builder },
    ];
    for (const [at, { note, noteBy }] of notes.entries()) {
      const call = { toolName: PUSH, input: {}, toolUseId: `tool-${String(at)}` };
      turn.guard(call);
      const decision = turn.spec.canUseTool({ ...call, escalated: false, signal: turn.signal });
      const card = await waitFor(() => listInbox(w.state.db, { states: ['OPEN'] })[0]);
      w.inbox.answer(card.id, { choice: PermissionChoice.Deny, note }, Answerer.Builder, {
        noteBy,
      });
      await decision;
      ready = true;
    }
    return { text: 'Done.' };
  };
  w.chat.send(
    chat.conversationId,
    { text: 'Widen the sidebar and open a pull request.', mentions: [], pictures: [] },
    Answerer.Builder,
  );
  await w.engine.settled(chat.conversationId);
  expect(asked).toHaveLength(2);
  for (const { state } of asked) {
    expect(state).toContain('hold it until Friday');
    expect(state).not.toContain('push it today');
  }
});
