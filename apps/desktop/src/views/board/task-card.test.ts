import { AreaRole, CiStopped, mintId, type AreaDef } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { batchDto, taskDto, workstreamDto } from '../../test/fixtures';
import { cardSummary } from './task-card';
import { ciLine, ciResult } from './ci-line';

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

  it('keeps a stopped repair on its original pull request and names every failed job', () => {
    // Value: protects=the Board explains a submitted CI repair without promising an Inbox card;
    //   fails_when=a repair loses its root stop or only names the aggregate; why_new=escaped bug;
    //   no_claim=the job logs explain the failures
    const root = batchDto({
      id: mintId('Batch'),
      state: 'SHIPPED',
      prUrl: 'https://github.com/acme/widgets/pull/106',
      pr: {
        state: 'open',
        checks: 'failing',
        failingChecks: [
          { name: 'unit', url: null },
          { name: 'lint', url: null },
        ],
        checkedAt: '2026-12-13T12:00:00.000Z',
        unknownReason: null,
      },
      prRequired: {
        state: 'failing',
        failing: [{ name: 'all checks', link: null, jobId: null, runId: null, description: null }],
        pending: [],
        cancelled: [],
      },
      ciStopped: CiStopped.Limit,
    });
    const repair = batchDto({
      projectId: root.projectId,
      state: 'SHIPPED',
      prUrl: root.prUrl,
      pr: root.pr,
      ciFixOf: root.id,
    });
    const task = taskDto({
      status: 'done',
      boardStatus: 'blocked',
      blocked: {
        why: 'CI still fails and 10db reached its fix limit',
        next: 'Fix the failing checks on PR #106. This task moves to Done on merge',
      },
    });

    expect(
      cardSummary(
        task,
        AREAS,
        workstreamDto({ state: 'DONE', batchId: repair.id }),
        repair,
        null,
        null,
        null,
        undefined,
        [root, repair],
      ),
    ).toContain(
      'PR #106 · unit, lint failed (all checks) · fix limit reached after 1 fix. Fix the checks to merge.',
    );

    const waiting = { ...root, ciStopped: null };
    const running = batchDto({
      projectId: root.projectId,
      title: 'Repair the tests',
      ciFixOf: root.id,
      prUrl: null,
      state: 'OPEN',
    });
    expect(ciLine(waiting, [waiting, repair, running])?.line).toContain(
      'fixing in "Repair the tests"',
    );
    expect(
      cardSummary(
        { ...task, boardStatus: 'in_review', blocked: undefined },
        AREAS,
        workstreamDto({ state: 'DONE', batchId: repair.id }),
        repair,
        null,
        null,
        null,
        undefined,
        [waiting, repair],
      ),
    ).toContain('1 fix submitted · waiting for CI to update');

    // Required jobs can report success before the workflow has even created its final check.
    const checking = batchDto({
      ...waiting,
      pr: {
        state: 'open',
        checks: 'pending',
        failingChecks: [],
        checkedAt: '2026-12-13T12:01:00.000Z',
        unknownReason: null,
      },
      prRequired: { state: 'passing', failing: [], pending: [], cancelled: [] },
    });
    expect(ciLine(repair, [checking, repair])?.line).toBe('Pull request open · CI running');
    expect(ciResult(checking, [checking, repair])).toBeNull();
  });
});
