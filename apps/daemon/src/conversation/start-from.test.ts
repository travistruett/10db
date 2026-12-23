import { AccountId, Provider } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { startFrom, type AgentThread, type StartFacts } from './start-from';

const here = {
  accountId: AccountId.parse('acc_01a1e181-e4df-726a-9cc7-a42620c8c988'),
  harness: Provider.Claude,
};
const otherAccount = {
  ...here,
  accountId: AccountId.parse('acc_01a1e786-ac79-71dc-8677-b7dd0b57948a'),
};
const otherHarness = { ...here, harness: Provider.Codex };
const own = (ran: AgentThread['ran']): AgentThread => ({ id: 'own', ran });
const source = (over: Partial<NonNullable<StartFacts['source']>> = {}): StartFacts['source'] => ({
  thread: { id: 'theirs', ran: here },
  taken: false,
  fits: true,
  failed: false,
  ...over,
});
const alone: StartFacts = { on: here, own: null, keepsOwn: () => true, spoke: false, source: null };

describe('how a conversation’s next session begins', () => {
  it.each<[string, Partial<StartFacts>, ReturnType<typeof startFrom>]>([
    ['a first message', {}, { kind: 'nothing' }],
    ['its own session, on the pair that ran it', { own: own(here) }, { kind: 'resume', id: 'own' }],
    ['its own session with no row', { own: own(null) }, { kind: 'resume', id: 'own' }],
    ['another account', { own: own(otherAccount), spoke: true }, { kind: 'digest' }],
    ['another harness', { own: own(otherHarness), spoke: true }, { kind: 'digest' }],
    [
      'an owner that refuses',
      { own: own(here), keepsOwn: () => false, spoke: true },
      { kind: 'digest' },
    ],
    ['a lost session after a reply', { spoke: true }, { kind: 'digest' }],
    ['a source on this pair', { source: source() }, { kind: 'copy', id: 'theirs' }],
    [
      'a source on another account',
      { source: source({ thread: { id: 'theirs', ran: otherAccount } }) },
      { kind: 'digest' },
    ],
    [
      'a source on another harness',
      { source: source({ thread: { id: 'theirs', ran: otherHarness } }) },
      { kind: 'digest' },
    ],
    ['a source with no session', { source: source({ thread: null }) }, { kind: 'digest' }],
    ['a source with too many pictures', { source: source({ fits: false }) }, { kind: 'digest' }],
    ['a copy that failed', { source: source({ failed: true }) }, { kind: 'digest' }],
    // A source is taken once: later starts never pick up what was said there since.
    [
      'a source taken, its copy running',
      { own: own(here), source: source({ taken: true }) },
      { kind: 'resume', id: 'own' },
    ],
    ['a source taken, its copy lost', { source: source({ taken: true }) }, { kind: 'digest' }],
  ])('%s', (_name, facts, expected) => {
    expect(startFrom({ ...alone, ...facts })).toEqual(expected);
  });
});
