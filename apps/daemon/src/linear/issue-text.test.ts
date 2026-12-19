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
    name: 'a bold label with its sentence and no dash or colon; bold at a line start ends the section',
    body: '**Done when** the list is quick.\n**Slow** pages also fail.',
    criteria: ['the list is quick.'],
    why: '',
  },
  {
    name: 'a whole issue written in bold labels: a decision line, code spans and a paragraph of links',
    body: [
      '**Decided by Sam · December 17** — ship the digest first.',
      '',
      '**Done when** the `digest.json` file lists `three` rows.',
      '',
      '**Blockers** The producer needs a typed link, see [FRN-6](<https://linear.app/sample/issue/FRN-6>) and [FRN-7](<https://linear.app/sample/issue/FRN-7>).',
      '',
      '**Progress** Started.',
    ].join('\n'),
    criteria: ['the `digest.json` file lists `three` rows.'],
    why: '',
  },
  {
    name: 'no section names nothing: nothing is invented',
    body: 'Just some words about a sample thing.\n\n- a list that is not criteria',
    criteria: [],
    why: '',
  },
  {
    name: 'an inline label takes its own paragraph, not a later unrelated list',
    body: '**Done when** — the report opens.\n\nSome context.\n\nLinks:\n- https://example.com/a\n- see AMP-3',
    criteria: ['the report opens.'],
    why: '',
  },
  {
    name: 'a list ends at the first blank line, so the notes after it are not criteria',
    body: '## Done when\n- A\n- B\n\nNotes for whoever builds it:\n- use the old client\n- do not touch billing',
    criteria: ['A', 'B'],
    why: '',
  },
  {
    name: 'a nested item folds into its parent',
    body: '## Done when\n- Works on\n  - mobile\n  - desktop\n- Loads fast',
    criteria: ['Works on; mobile; desktop', 'Loads fast'],
    why: '',
  },
  {
    name: 'a fenced block is skipped, even with a heading-like line inside',
    body: '## Done when\n- run it:\n```\n- run: make test\n# comment\n```\n- the report opens',
    criteria: ['run it:', 'the report opens'],
    why: '',
  },
  {
    name: 'a table is not read: none',
    body: '## Done when\n| a | b |\n|---|---|\n| 1 | 2 |',
    criteria: [],
    why: '',
  },
  {
    name: 'prose and a list across a blank line is not read: none',
    body: '## Done when\n\nIt should work.\n\n- first\n- second',
    criteria: [],
    why: '',
  },
  {
    name: 'ticked checkboxes are still criteria',
    body: '## Done when\n- [x] Done one\n- [X] Done two\n- [ ] Open three',
    criteria: ['Done one', 'Done two', 'Open three'],
    why: '',
  },
  {
    name: 'a loose list keeps all its items',
    body: '## Done when\n- A\n\n- B\n\n## Other\n- C',
    criteria: ['A', 'B'],
    why: '',
  },
  {
    name: '"Tests pass" is a process, not a criterion: none',
    body: '## Done when\n- Tests pass',
    criteria: [],
    why: '',
  },
  {
    name: 'an empty Done when falls to the Acceptance criteria that follows',
    body: '## Done when\n\n## Acceptance criteria\n- A',
    criteria: ['A'],
    why: '',
  },
  {
    name: 'a why is not cut at "e.g."',
    body: '## Why\nUsers, e.g. admins, wait. Then they leave.',
    criteria: [],
    why: 'Users, e.g. admins, wait.',
  },
  {
    name: 'a heading with a long run of spaces is one line, read at once',
    body: `# t${' '.repeat(3000)}x\n**Done when** — it works.`,
    criteria: ['it works.'],
    why: '',
  },
  {
    name: 'an inline sentence ending in a colon introduces the list under it',
    body: '**Done when** all of these hold:\n\n* The list is published.\n* Each role sees its own work.\n\n**Notes** Later.',
    criteria: ['The list is published.', 'Each role sees its own work.'],
    why: '',
  },
  {
    name: 'a lead-in with its list on the next line, under a heading',
    body: '## Done when\nThese hold:\n- A\n- B',
    criteria: ['A', 'B'],
    why: '',
  },
  {
    name: 'a lead-in and its list across a blank line, under a heading',
    body: '## Done when\n\nThese hold:\n\n- A\n- B\n\nNotes:\n- not this',
    criteria: ['A', 'B'],
    why: '',
  },
  {
    name: 'a lead-in with no list after it gives none',
    body: '**Done when** all of these hold:\n\nSome other paragraph.',
    criteria: [],
    why: '',
  },
  {
    name: 'a continuation line with no indent belongs to its item',
    body: '## Done when\n- A\ncontinued with no indent\n- B\n- C',
    criteria: ['A continued with no indent', 'B', 'C'],
    why: '',
  },
  {
    name: 'a rule line is never an item and ends the list',
    body: '## Done when\n- A\n- B\n* * *\n- C',
    criteria: ['A', 'B'],
    why: '',
  },
  {
    name: 'an inline done-when ends at the next known bold label on its line',
    body: '**Done when** the report opens. **Blockers** None.',
    criteria: ['the report opens.'],
    why: '',
  },
  {
    name: 'nested items join their parent with a semicolon, or a space after a colon',
    body: '## Done when\n- Pages load:\n  - the first\n  - the second\n- Search works\n  - for titles\n  - for authors',
    criteria: ['Pages load: the first; the second', 'Search works; for titles; for authors'],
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

  // Each shape is one that makes a backtracking or rescanning parser quadratic or worse; the parser runs on the
  // daemon's event loop for every list load and import.
  const LONG = 200_000;
  const awkward: readonly (readonly [string, string])[] = [
    ['one heading with a long run of spaces', `# t${' '.repeat(LONG)}x`],
    ['one bold label with a long run of spaces', `**Done when**${' '.repeat(LONG)}x`],
    ['a long run of tag openers', '<issue '.repeat(LONG / 7)],
    ['a long run of attribute names in a tag', `<issue ${'a'.repeat(LONG)}>`],
    ['a long run of colons and spaces', `**Why**${': '.repeat(LONG / 2)}`],
    ['a long run of list items', `## Done when\n${'- a\n'.repeat(LONG / 4)}`],
    ['a long run of nested list items', `## Done when\n- a\n${'  - b\n'.repeat(LONG / 6)}`],
    ['a long run of headings', '## Why\n'.repeat(LONG / 7)],
    ['a long run of done-when headings', '## Done when\n'.repeat(LONG / 13)],
    ['a long run of blank lines between list items', `## Done when\n${'- a\n\n'.repeat(LONG / 5)}`],
    ['one very long list item', `## Done when\n- ${'word '.repeat(LONG / 5)}`],
    ['a long run of table rows', `## Done when\n${'| a | b |\n'.repeat(LONG / 10)}`],
    ['a long run of fences', '```\n'.repeat(LONG / 4)],
    ['one very long why', `**Why:** ${'a. '.repeat(LONG / 3)}`],
  ];
  it.each(awkward)('reads %s in well under a second', (_name, body) => {
    const started = performance.now();
    readIssueText(body);
    expect(performance.now() - started).toBeLessThan(250);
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
        'Not a tag: <issue-tracker label="X" href="https://example.com/x"/>',
        'Text inside: <issue id="d4" href="https://linear.app/sample/issue/SMP-4">SMP-4</issue>.',
      ].join('\n'),
    );
    expect(text.body).toBe(
      [
        'Blocked by [SMP-3](https://linear.app/sample/issue/SMP-3).',
        'See [Fix sample](https://github.com/sample/repo/pull/9)',
        'and Shot here.',
        'Not a tag: <issue-tracker label="X" href="https://example.com/x"/>',
        'Text inside: [SMP-4](https://linear.app/sample/issue/SMP-4).',
      ].join('\n'),
    );
  });
});
