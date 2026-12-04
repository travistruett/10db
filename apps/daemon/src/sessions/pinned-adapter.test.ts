import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { testPolicy } from '../../test/fixtures';
import { CopyVerdict } from '../environment';
import { claudeCapabilities } from './capabilities';
import { createChannel } from './channel';
import { createPinnedAdapter } from './pinned-adapter';
import {
  SessionEndReason,
  type AgentAdapter,
  type LaneSessionSpec,
  type SessionEvent,
  type TurnResult,
} from './types';
import { createUnavailableAdapter } from './unavailable-adapter';

const spec: LaneSessionSpec = {
  sessionId: mintId('Session'),
  conversationId: null,
  policy: testPolicy(),
  cwd: '/repo',
  prompt: 'Task: Alpha\nDo it.',
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  resumeProviderSessionId: null,
  env: { PATH: '/usr/bin:/bin' },
  account: {
    accountId: mintId('Account'),
    label: 'API key',
    kind: 'anthropic_api_key',
    harness: 'claude',
    identity: null,
  },
  projectMcpServers: {},
  yourMcpServers: {},
  claudeConnectors: false,
  sandbox: null,
  mcp: { url: 'http://127.0.0.1:4317/mcp', token: 'session-token', toolTimeoutMs: 900_000 },
  preToolUse: () => ({ decision: 'allow' }),
  canUseTool: () => Promise.resolve({ behavior: 'allow' }),
  profile: {
    kind: 'lane',
    workstreamId: mintId('Workstream'),
    sequence: 1,
    allowedTools: ['Read'],
  },
};

const capabilities: AgentAdapter['capabilities'] = (account, model) =>
  claudeCapabilities(account.kind, model);

const turn = (result: TurnResult): SessionEvent => ({
  type: 'turn_complete',
  result,
  inputTokens: 1,
  outputTokens: 1,
  cachedTokens: 0,
  cacheWriteTokens: 0,
  calls: 1,
  costUsd: 0,
});

const ended = (reason: SessionEndReason, noPrompt = false): SessionEvent => ({
  type: 'ended',
  reason,
  message: null,
  ...(noPrompt ? { noPrompt: true as const } : {}),
});

/** The copy at `/copies/agent`, whose session sends `events`; the CLI is the only stand-in. */
function copySending(events: readonly SessionEvent[]): AgentAdapter {
  return {
    ...createUnavailableAdapter('not under test', capabilities),
    open: () => {
      const channel = createChannel<SessionEvent>();
      for (const event of events) channel.push(event);
      channel.end();
      return {
        events: channel,
        send: () => undefined,
        interrupt: () => Promise.resolve(null),
        stop: () => Promise.resolve(),
        setModel: () => Promise.resolve(),
      };
    },
  };
}

describe('a session on a pinned copy', () => {
  it.each([
    { ends: 'in an error', events: [ended(SessionEndReason.Error)], verdict: CopyVerdict.Crashed },
    {
      ends: 'refusing its sandbox before the prompt',
      events: [ended(SessionEndReason.SandboxRefused, true)],
      verdict: CopyVerdict.Crashed,
    },
    {
      ends: 'with no account read before the prompt',
      events: [ended(SessionEndReason.BillingRefused, true)],
      verdict: CopyVerdict.Crashed,
    },
    {
      ends: 'in an error after its only turn failed',
      events: [turn('error'), ended(SessionEndReason.Error)],
      verdict: CopyVerdict.Crashed,
    },
    {
      ends: 'in an error after a finished turn',
      events: [turn('success'), ended(SessionEndReason.Error)],
      verdict: CopyVerdict.Proved,
    },
    {
      ends: 'completed',
      events: [ended(SessionEndReason.Completed)],
      verdict: CopyVerdict.Proved,
    },
    { ends: 'stopped', events: [ended(SessionEndReason.Stopped)], verdict: CopyVerdict.Neutral },
    {
      ends: 'rate limited',
      events: [ended(SessionEndReason.RateLimited)],
      verdict: CopyVerdict.Neutral,
    },
    {
      ends: 'refused billing after the prompt',
      events: [ended(SessionEndReason.BillingRefused)],
      verdict: CopyVerdict.Neutral,
    },
  ])('that ends $ends tells the copy watch $verdict', async ({ events, verdict }) => {
    const heard: [string, CopyVerdict][] = [];
    const adapter = createPinnedAdapter(
      () => ({ ready: true, path: '/copies/agent' }),
      () => copySending(events),
      capabilities,
      undefined,
      (path, end) => {
        heard.push([path, end]);
      },
    );
    const seen: SessionEvent[] = [];
    for await (const event of adapter.open(spec).events) seen.push(event);
    expect(seen).toEqual(events);
    expect(heard).toEqual([['/copies/agent', verdict]]);
  });
});
