import { AreaRole, mintId, type AreaDef } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { batchDto, taskDto, workstreamDto } from '../../test/fixtures';
import { cardSummary } from './task-card';

const AREAS: AreaDef[] = [
  { name: 'shape', globs: ['src/shape/**'], role: AreaRole.Page, label: 'Plan' },
  { name: 'greeting', globs: ['src/greeting/**'] },
];

describe('cardSummary', () => {
  it('says a page by its label and any other area by its name', () => {
    const task = taskDto({ areas: ['shape', 'greeting'] });
    expect(cardSummary(task, AREAS, undefined)).toContain('Areas: Plan, greeting.');
  });

  // A Workbench pass's pull request is open before its batch ships.
  it("says the required checks of an open pass's pull request on its page cards", () => {
    const batch = batchDto({
      passId: mintId('Pass'),
      prUrl: 'https://github.com/acme/widgets/pull/7',
      pr: {
        state: 'open',
        checks: 'failing',
        failingChecks: [],
        checkedAt: '2026-10-13T12:00:00.000Z',
        unknownReason: null,
      },
      prRequired: {
        state: 'failing',
        failing: [{ name: 'lint', link: null, jobId: null, runId: null, description: null }],
        pending: [],
        cancelled: [],
      },
    });
    const said = (state: 'QUEUED' | 'WAITING_HUMAN') =>
      cardSummary(taskDto(), AREAS, workstreamDto({ state }), batch);

    // What asks the builder leads; else a failing check does, so the card's two lines name it.
    expect(said('WAITING_HUMAN')).toContain(
      'Waiting on you in the UI Workbench · Pull request open · CI failed: lint.',
    );
    expect(said('QUEUED')).toContain('Pull request open · CI failed: lint · In the UI Workbench');
  });
});
