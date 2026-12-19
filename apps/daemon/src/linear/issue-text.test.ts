import { WHY_MAX } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { readIssueText } from './issue-text';

const cases: readonly {
  readonly name: string;
  readonly body: string | null;
  readonly criteria: readonly string[];
  readonly why: string;
}[] = [
  {
    name: 'a bold label with its sentence on the same line after a dash',
    body: '**Done when** — the sample report opens without an error.\n\n**Notes:** More notes.',
    criteria: ['the sample report opens without an error.'],
    why: '',
  },
  {
    name: 'a bold label with a colon and a paragraph below it',
    body: '**Done when:**\nThe sample report opens.\nIt lists three rows.\n\n**Notes**\nIgnored.',
    criteria: ['The sample report opens. It lists three rows.'],
    why: '',
  },
  {
    name: 'a heading with list items, each one criterion, checkboxes and continuations kept whole',
    body: '## Acceptance criteria\n- [ ] First check\n- Second check that\n  runs on two lines\n1. Third check\n\n## Other\n- not this',
    criteria: ['First check', 'Second check that runs on two lines', 'Third check'],
    why: '',
  },
  {
    name: 'a Definition of done heading',
    body: '### Definition of done\nThe sample page ships.',
    criteria: ['The sample page ships.'],
    why: '',
  },
  {
    name: 'why from End-user value, the first sentence only',
    body: '**End-user value:** Readers find the sample faster. They also share it. \n\n**Done when** — it is found.',
    criteria: ['it is found.'],
    why: 'Readers find the sample faster.',
  },
  {
    name: 'why from a Problem heading',
    body: '## Problem\nThe sample list is slow! Really slow.\n## Done when\n- It is quick',
    criteria: ['It is quick'],
    why: 'The sample list is slow!',
  },
  {
    name: 'a bold phrase opening a sentence is prose, not a label',
    body: '**Done when** the list is quick.\n**Slow** pages also fail.',
    criteria: [],
    why: '',
  },
  {
    name: 'no section names nothing: nothing is invented',
    body: 'Just some words about a sample thing.\n\n- a list that is not criteria',
    criteria: [],
    why: '',
  },
  { name: 'no body', body: null, criteria: [], why: '' },
];

describe('readIssueText', () => {
  it.each(cases)('$name', ({ body, criteria, why }) => {
    const text = readIssueText(body);
    expect(text.criteria).toEqual(criteria);
    expect(text.why).toBe(why);
  });

  it('cuts a long why to the field limit', () => {
    const text = readIssueText(`**Why:** ${'word '.repeat(80)}end.`);
    expect(text.why.length).toBeLessThanOrEqual(WHY_MAX);
    expect(text.why.endsWith('…')).toBe(true);
  });

  it("writes Linear's own tags as plain links and keeps a label when the tag has no https link", () => {
    const text = readIssueText(
      [
        'Blocked by <issue id="a1" label="SMP-3" href="https://linear.app/sample/issue/SMP-3"></issue>.',
        'See <pull-request id="b2" label="Fix sample" href="https://github.com/sample/repo/pull/9"/>',
        'and <linear-image id="c3" label="Shot" href="javascript:alert(1)"/> here.',
      ].join('\n'),
    );
    expect(text.body).toBe(
      [
        'Blocked by [SMP-3](https://linear.app/sample/issue/SMP-3).',
        'See [Fix sample](https://github.com/sample/repo/pull/9)',
        'and Shot here.',
      ].join('\n'),
    );
  });
});
