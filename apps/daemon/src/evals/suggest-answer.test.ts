import { describe, expect, it } from 'vitest';
import type { Signal } from './proposal-signals';
import { parseProposals, parseSuggestAnswer } from './suggest-answer';

describe('parseSuggestAnswer', () => {
  it('shows nothing for a reply that is malformed or too big, and reads a fenced good one', () => {
    expect(parseSuggestAnswer('cases', 'Sorry, I cannot do that.').ok).toBe(false);
    expect(parseSuggestAnswer('check', '{"check":"oracle","rule":"x"}').ok).toBe(false);
    expect(parseSuggestAnswer('tighten', `{"behavior":"${'a'.repeat(601)}"}`).ok).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      input: `case ${String(i)}`,
      expected: 'refuses',
      reason: '',
    }));
    expect(parseSuggestAnswer('cases', JSON.stringify({ cases: eleven })).ok).toBe(false);
    expect(
      parseSuggestAnswer(
        'cases',
        'Here you go:\n```json\n{"cases":[{"input":"a","expected":"refuses","reason":"odd"}]}\n```',
      ),
    ).toEqual({
      ok: true,
      answer: { kind: 'cases', cases: [{ input: 'a', expected: 'refuses', reason: 'odd' }] },
    });
  });
});

describe('parseProposals', () => {
  const signals: readonly Signal[] = [
    {
      id: 'F1',
      kind: 'fix',
      text: 'fix: stop inventing tracking numbers',
      ref: 'abc1234',
      detail: '',
      paths: ['src/reply.ts'],
      aboutModel: true,
    },
  ];
  const suggested = (over: Record<string, unknown>) => ({
    name: 'Order replies',
    behavior: 'Never invents a tracking number.',
    why: 'It did once.',
    evidence: ['F1'],
    where: [],
    check: 'rule',
    rule: 'No number that is not in the data.',
    cases: [],
    ...over,
  });
  const read = (evals: readonly unknown[]) =>
    parseProposals(JSON.stringify({ evals }), signals, new Set(['src/reply.ts']));

  it("shows only evidence and paths 10db found, in the project's words", () => {
    const answer = read([
      suggested({ evidence: ['F9', 'F1'], where: ['src/made-up.ts'] }),
      suggested({ name: 'Made up', evidence: ['F9'] }),
      { name: 'Malformed' },
    ]);
    expect(answer).toMatchObject({
      ok: true,
      answer: {
        evals: [
          {
            name: 'Order replies',
            evidence: [
              { kind: 'fix', text: 'fix: stop inventing tracking numbers', ref: 'abc1234' },
            ],
            where: ['src/reply.ts'],
          },
        ],
      },
    });
    // Nothing worth testing is an answer; suggestions that all rest on nothing are not.
    expect(read([]).ok).toBe(true);
    expect(read([suggested({ evidence: ['F9'] })]).ok).toBe(false);
  });
});
