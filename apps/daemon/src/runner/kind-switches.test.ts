import { Delivery, KindInput, StepRole, WorkspaceMode } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { proposalFiling } from '../inbox';
import { proposePlacement } from '../placement';
import { SEEDED_KINDS } from '../team';
import { shipsAtRetryLimit } from './limit-ship';
import { forcedReview } from './forced-review';

// What the four risk tags did before kinds: review forced for all four, a rejection at the limit failing
// security and auth, a separate copy for migration and dependency, and a card for every proposal that had one.
const BEFORE = {
  security: { review: true, failsAtLimit: true, ownCopy: false, card: true },
  auth: { review: true, failsAtLimit: true, ownCopy: false, card: true },
  migration: { review: true, failsAtLimit: false, ownCopy: true, card: true },
  dependency: { review: true, failsAtLimit: false, ownCopy: true, card: true },
  schema: { review: false, failsAtLimit: false, ownCopy: false, card: false },
  infra: { review: false, failsAtLimit: false, ownCopy: false, card: false },
  ui: { review: false, failsAtLimit: false, ownCopy: false, card: false },
  docs: { review: false, failsAtLimit: false, ownCopy: false, card: false },
} as const;

const seeded = SEEDED_KINDS.map((kind) => KindInput.parse(kind));
const gateRun = [{ kind: 'gate', exitCode: 0 }] as const;

describe('the seeded kinds carry the behaviour the risk tags had', () => {
  it('forces review, fails at the limit, takes its own copy and raises a card as its risk tag did', () => {
    for (const [key, before] of Object.entries(BEFORE)) {
      const kind = seeded.find((k) => k.key === key);
      if (kind === undefined) throw new Error(`no seeded kind ${key}`);
      const task = { kinds: [kind] };
      expect
        .soft(forcedReview(task.kinds, { files: [] }, []) !== null, `${key}: review`)
        .toBe(before.review);
      expect
        .soft(
          shipsAtRetryLimit({
            role: StepRole.Review,
            kinds: task.kinds,
            evidence: [...gateRun],
            commits: 1,
          }),
          `${key}: ships at the limit`,
        )
        .toBe(!before.failsAtLimit);
      const placement = proposePlacement(
        {
          delivery: Delivery.PullRequest,
          workspaceMode: WorkspaceMode.Shared,
          localCopies: false,
          gateCommand: null,
          isolate: [],
        },
        { areas: [], kinds: [kind] },
      );
      expect
        .soft(placement.workspaceMode === WorkspaceMode.Worktree, `${key}: own copy`)
        .toBe(before.ownCopy);
      const filing = proposalFiling({
        kind: 'new_task',
        title: 'Reword the criterion',
        body: 'It is unclear.',
        kinds: [key],
        known: seeded,
        limit: 1200,
      });
      expect.soft(!filing.file, `${key}: card`).toBe(before.card);
    }
  });

  it('files a prerequisite over the size limit, and still cards one that carries a kind asking for a card', () => {
    const long = {
      kind: 'new_task' as const,
      title: 'Add the index first',
      body: 'x'.repeat(2000),
    };
    const base = { ...long, known: seeded, limit: 1200, prerequisite: true };
    expect(proposalFiling({ ...long, known: seeded, limit: 1200 }).file).toBe(false);
    expect(proposalFiling(base).file).toBe(true);
    expect(proposalFiling({ ...base, kinds: ['migration'] })).toMatchObject({
      file: false,
      reason: "It changes stored data in a way that can't simply be undone.",
    });
  });
});
