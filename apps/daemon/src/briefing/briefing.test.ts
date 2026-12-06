import type { ContextPack } from '@10db/contracts';
import { Provider } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { buildSessionPrompt } from './index';

const task = {
  title: 'Add the badge',
  description: 'A status badge.',
  acceptanceCriteria: ['Badge renders', 'Has a test'],
};
const emptyPack: ContextPack = {
  task,
  claims: [],
  handoff: null,
  pendingAnswer: null,
  knowledge: {
    policies: [],
    heuristics: [],
    decisions: [],
    budget: 1500,
    budgetUsed: 0,
    dropped: { policies: 0, heuristics: 0, decisions: 0 },
    droppedCount: 0,
    empty: true,
  },
  plan: null,
  mockups: [],
  implementationReport: null,
};
const implementStep = {
  index: 0,
  count: 1,
  role: 'implement',
  personaName: 'Implementer',
  instructions: null,
  skills: [],
  tools: 'edit',
} as const;
const base = {
  provider: Provider.Claude,
  step: implementStep,
  priorResults: [],
  previousResult: null,
  earlierResults: [],
  revisedBy: null,
  task,
  claims: [{ kind: 'area' as const, name: 'ui' }],
  handoff: null,
  answer: null,
  evidence: null,
  recovery: null,
  contextPack: emptyPack,
};

// A lane nobody watches is told its questions never wait; a pass keeps asking.
describe('a question in a task nobody watches', () => {
  const ASK_LINE =
    'When a decision is not yours to make, ask with ask_human (or your question tool).';

  it('an unattended lane is told to name the option it goes ahead with', () => {
    const prompt = buildSessionPrompt({ ...base, action: { kind: 'start' }, attended: false });
    expect(prompt).toContain("name the option you'll go ahead with in assume");
    expect(prompt).not.toContain(ASK_LINE);
  });
});

// AMP-144: a Codex lane nobody watched never read the skipped-call rule, routed around a refused
// test run and then reported itself blocked.
describe('a skipped call in a Codex lane nobody watches', () => {
  it('is told to carry on, and that a test it cannot run is no reason to stop', () => {
    const prompt = buildSessionPrompt({
      ...base,
      provider: Provider.Codex,
      action: { kind: 'start' },
      sandboxed: true,
      attended: false,
    });
    expect(prompt).toContain('is left out on purpose: carry on without it');
    expect(prompt).toContain('A test or check that a refusal or the sandbox keeps from running');
  });
});
