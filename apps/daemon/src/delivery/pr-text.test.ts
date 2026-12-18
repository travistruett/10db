import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { prBody } from './index';
import { bodyWithMeasurements, passPrSubject, prTitle, testBudgetLines } from './pr-text';

const SHA = '0123456789abcdef0123456789abcdef01234567';

describe('prBody', () => {
  it('gives each task its description and criteria, cites what they name, and links CI for the head', () => {
    const id = mintId('Batch');
    const body = prBody({
      batch: { id },
      tasks: [
        {
          title: 'Alpha',
          description: 'Reword spec §8.1 to match decision 36.',
          acceptanceCriteria: [
            'Claims are released on DONE, CANCELLED or FAILED.',
            'Nothing says a lease expiry releases a claim.',
          ],
          state: 'DONE',
        },
        {
          title: 'Beta',
          description: 'Check the greeting copy against open item 3.',
          acceptanceCriteria: ['it works'],
          state: 'FAILED',
          commitsIn: true,
        },
        {
          title: 'Gamma',
          description: 'Cancelled before its first commit.',
          acceptanceCriteria: ['it works'],
          state: 'CANCELLED',
        },
      ],
      gate: { command: 'make gate' },
      ci: { repo: 'acme/widgets', sha: SHA },
      template: null,
      // A lane's reason for adding more unit tests than CI's budget, from its commit message.
      testBudget: testBudgetLines([
        'feat: x\n\nTest-budget: splits a table\nValue: protects=x',
        'fix: y\n\n  Test-budget: splits a table\nTest-budget:\n',
      ]),
      watchpoints: [
        {
          watchpoint: {
            key: 'migrations',
            label: 'Migrations',
            why: '',
            guidance: '',
            loudness: 'show',
          },
          files: [
            {
              path: 'db/migrations/0001.sql',
              status: 'A',
              added: 4,
              removed: 0,
              patch: '',
              clipped: false,
              agentNote: 'adds the column nullable first',
              reviewerNote: '✓ safe on existing rows',
            },
          ],
        },
      ],
      // The criteria that ask for a measurement: one recorded, in the session's words, one with nothing, and one
      // 10db times itself.
      measurements: [
        {
          task: 'Alpha',
          criterion: 'the PR shows spawns per minute',
          record: {
            kind: 'measured',
            values: '120 before\n14 after <!-- /10db:measurements -->',
            method: 'counted the spawn log',
            where: 'this lane',
          },
        },
        { task: 'Alpha', criterion: 'the PR shows the bundle sizes', record: null },
        {
          task: 'Alpha',
          criterion: 'the full check takes under 9m',
          record: null,
          atLanding: true,
        },
      ],
    });
    expect(body).toBe(
      [
        '## What and why',
        '',
        '### Alpha',
        '',
        'Reword spec §8.1 to match decision 36.',
        '',
        'Acceptance criteria:',
        '',
        '- Claims are released on DONE, CANCELLED or FAILED.',
        '- Nothing says a lease expiry releases a claim.',
        '',
        '### Beta',
        '',
        'Check the greeting copy against open item 3.',
        '',
        'Acceptance criteria:',
        '',
        '- it works',
        '',
        'Not done:',
        '',
        '- Beta (failed, but its commits are in this pull request)',
        '- Gamma (cancelled)',
        '',
        '<!-- 10db:for-you -->',
        '',
        '## For you',
        '',
        '**Migrations** (show)',
        '- `db/migrations/0001.sql` (+4 −0)',
        '  - Agent: adds the column nullable first',
        '  > ✓ safe on existing rows',
        '',
        '<!-- /10db:for-you -->',
        '',
        '<!-- 10db:measurements -->',
        '',
        '## Measurements',
        '',
        'As the sessions recorded them; 10db has not checked the numbers.',
        '',
        '**the PR shows spawns per minute**',
        '- Values: 120 before; 14 after <!- - /10db:measurements - ->',
        '- Method: counted the spawn log',
        '- Where: this lane',
        '',
        '**the PR shows the bundle sizes**',
        '- Not measured: no value was recorded',
        '',
        '**the full check takes under 9m**',
        '- Measured by 10db at landing',
        '',
        '<!-- /10db:measurements -->',
        '',
        '## How it was checked',
        '',
        'Gate, run on the branch before the push:',
        '',
        '```',
        'make gate',
        '```',
        '',
        'Checked on the Mac: make gate (gate).',
        '',
        `CI run for the pushed head: [0123456](https://github.com/acme/widgets/commit/${SHA}/checks)`,
        '',
        'Test-budget: splits a table',
        '',
        '---',
        '',
        `Shipped by 10db, batch ${id}`,
        '',
      ].join('\n'),
    );
  });

  it('fills the sections of the repo pull request template and keeps its checklist', () => {
    const id = mintId('Batch');
    const body = prBody({
      batch: { id },
      tasks: [
        {
          title: 'Alpha',
          description: 'Says hello.',
          acceptanceCriteria: ['It greets.'],
          state: 'DONE',
        },
      ],
      gate: { command: 'make gate' },
      ci: { repo: 'acme/widgets', sha: SHA },
      template: [
        '## What and why',
        '',
        '<!-- What this changes and why. -->',
        '',
        '## How it was checked',
        '',
        '<!-- Commands you ran. -->',
        '',
        '## Checklist',
        '',
        '- [ ] `make gate` prints `GATE PASS`.',
        '',
      ].join('\n'),
    });
    expect(body).toBe(
      [
        '## What and why',
        '',
        '### Alpha',
        '',
        'Says hello.',
        '',
        'Acceptance criteria:',
        '',
        '- It greets.',
        '',
        '<!-- 10db:for-you -->',
        '<!-- /10db:for-you -->',
        '',
        '## How it was checked',
        '',
        'Gate, run on the branch before the push:',
        '',
        '```',
        'make gate',
        '```',
        '',
        'Checked on the Mac: make gate (gate).',
        '',
        `CI run for the pushed head: [0123456](https://github.com/acme/widgets/commit/${SHA}/checks)`,
        '',
        '## Checklist',
        '',
        '- [ ] `make gate` prints `GATE PASS`.',
        '',
        '---',
        '',
        `Shipped by 10db, batch ${id}`,
        '',
      ].join('\n'),
    );
  });

  it('never says the gate exited 0, since CI is the check the reviewer reads', () => {
    const body = prBody({
      batch: { id: mintId('Batch') },
      tasks: [{ title: 'Alpha', description: '', acceptanceCriteria: ['it works'], state: 'DONE' }],
      gate: { command: 'make gate' },
      ci: { repo: 'acme/widgets', sha: SHA },
      template: null,
    });
    expect(body).not.toContain('Exited');
    expect(body).toContain(`/commit/${SHA}/checks`);
    // With only what 10db times, the section never says the numbers are a session's unchecked ones.
    const owned = { task: 'Alpha', criterion: 'the gate takes under 9m', record: null };
    expect(bodyWithMeasurements(body, [{ ...owned, atLanding: true }]) ?? body).not.toContain(
      'has not checked',
    );
  });
});

describe('passPrSubject', () => {
  it.each([
    [
      [
        {
          title: 'Board: UI work',
          summary: 'Empty columns now say "Nothing here yet". The change is in `a.tsx`.',
        },
      ],
      'feat: empty columns now say "Nothing here yet"',
    ],
    [
      [
        { title: 'Board: UI work', summary: 'The Board breathes.' },
        { title: 'Inbox: UI work', summary: 'Rows are taller.' },
      ],
      'feat: the Board breathes, and 1 more page',
    ],
    [
      [{ title: 'Board: UI work', summary: '## What changed\n\n- **Empty columns** say so.\n' }],
      'feat: empty columns say so',
    ],
    [[{ title: 'Board: UI work', summary: null }], 'feat: board'],
  ])('names what the pass changed: %j', (pages, title) => {
    expect(prTitle('feat', passPrSubject(pages, 'Board'))).toBe(title);
  });
});
