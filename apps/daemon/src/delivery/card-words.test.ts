import { BatchState, WorkstreamId } from '@10db/contracts';
import { listBatches } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { CARD_TITLE_LIMIT } from '../inbox';
import { BaseCheckState } from '../github';
import {
  baseCards,
  branchCards,
  checkoutCards,
  leftOutCards,
  localBaseRedCard,
  prCards,
  shipCards,
  startCards,
  worktreeCards,
  wrongBranchCard,
  type Card,
  type CatchUpStop,
} from './cards';
import { copyLandingCards } from './copy-landing-cards';
import { handMadeCards } from './hand-made-cards';

/** The longest one-sentence summary a card that asks carries. */
const SENTENCE_LIMIT = 140;

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness({}, { trigger: false });
});
afterEach(() => {
  h.close();
});

// Value: protects=the plain titles of the start-refused and could-not-ship cards stay short and name no task,
// branch or deep path (the Inbox row names the work); fails_when=a card's title again holds a task or batch
// title, a long path, or runs past the title limit; why_new=these cards are the ones a builder answers to keep
// delivery going (core: git pushes and merges); no_claim=that each title reads well.
describe('the titles of the start and ship cards', () => {
  it('stay short and never hold the work, a branch or a deep path', () => {
    const task = h.addTask('Unmistakable task title', { areas: ['api'] });
    h.starter.startBatch(h.project.id, { title: 'Unmistakable batch title', taskIds: [task.id] });
    const [batch] = listBatches(h.store.db);
    if (batch === undefined) throw new Error('no batch was cut');
    const deep = '/Users/someone/Projects/deep/path/to/file.ts';
    const failure = new Error(`${deep} exploded`);
    const titles = [
      startCards.lanesRunning(h.project, 2).title,
      startCards.dirtyCheckout(h.project, [deep]).title,
      startCards.noOrigin(h.project).title,
      startCards.fetchFailed(batch.baseBranch, failure).title,
      startCards.branchMissing(batch.baseBranch).title,
      startCards.repoUnknown(h.project).title,
      startCards.notStarted(failure).title,
      startCards.notJoined(batch, failure).title,
      startCards.joinInterrupted(batch).title,
      startCards.cutInterrupted(batch).title,
      worktreeCards.pathExists(batch, deep).title,
      worktreeCards.seedFailed(batch, failure).title,
      shipCards.dirtyCheckout(batch, [deep]).card.title,
      shipCards.baseMarkers(batch, [deep]).card.title,
      shipCards.baseConflict(batch, [deep], 'conflict').card.title,
      shipCards.migrationsLost(batch, { note: deep }).card.title,
      shipCards.installBroken(batch, deep).card.title,
      shipCards.pushRejected(batch, deep).card.title,
      shipCards.pushDeclined(batch, deep).card.title,
      shipCards.pushServerError(batch, deep, 3).card.title,
      shipCards.pushTimedOut(batch, 60_000).card.title,
      shipCards.network(batch, 'push', failure).card.title,
    ];
    for (const title of titles) {
      expect(title.length).toBeLessThanOrEqual(CARD_TITLE_LIMIT);
      expect(title).not.toMatch(/Unmistakable|deep|\/|gate|lane|checkout|sandbox/i);
      expect(title).not.toContain(batch.branch);
    }
  });
});

// Value: protects=the titles and one-sentence summaries of the worktree, checkout, branch, pull-request,
// left-out and copy-landing cards stay short and name no task, branch or deep path, however hostile the input
// (core: git worktrees, pushes and merges); fails_when=a card's title again holds a task title, a branch or
// a deep path, or a summary runs past its limit or has to be cut; why_new=these are the cards a builder
// answers to remove work, switch their folder or unblock a merge; no_claim=that each sentence reads well.
describe('the words of the rest of the delivery cards', () => {
  it('keep every title and summary short, bounded and free of the work, a branch or a deep path', () => {
    const hostile = `${'Unmistakable '.repeat(25)}\n\u202Etitle`;
    const task = h.addTask(hostile, { areas: ['api'] });
    h.starter.startBatch(h.project.id, { title: hostile, taskIds: [task.id] });
    const [found] = listBatches(h.store.db);
    if (found === undefined) throw new Error('no batch was cut');
    const batch = { ...found, prUrl: 'https://github.com/o/r/pull/1', repo: 'o/r' };
    const deep = '/Users/someone/Projects/deep/path/to/hostile\nfile.ts';
    const failure = new Error(`${deep} exploded`);
    const place = { branch: 'feature/some-long-branch-name', sha: 'a'.repeat(40) };
    const project = { name: 'Alpha', repoPath: '/Users/someone/Projects/alpha' };
    const job = { name: hostile, link: null, jobId: null, runId: '1', description: null };
    const attempt = { workstreamId: WorkstreamId.parse('ws_x'), titles: [hostile] };
    const paths = [deep, deep];
    const offer = { kind: 'orphan', path: deep } as const;
    const stops: CatchUpStop[] = [
      { kind: 'conflict', paths },
      { kind: 'resolve', paths, why: 'why' },
      { kind: 'held', paths, why: 'why' },
      { kind: 'gate', name: 'gate', logPath: null },
      { kind: 'other', why: 'why' },
    ];
    const cards: Card[] = [
      worktreeCards.missing(batch, deep, 'waits'),
      worktreeCards.missing(batch, deep, 'failed'),
      worktreeCards.keptDirty(batch, project.repoPath, deep, paths, paths),
      worktreeCards.keptIgnored(batch, project.repoPath, deep, paths),
      worktreeCards.keptIgnored(batch, project.repoPath, deep, null),
      worktreeCards.orphanKept(project.repoPath, deep, paths, paths),
      worktreeCards.orphanKept(project.repoPath, deep, null, []),
      worktreeCards.orphanIgnored(project.repoPath, deep, paths),
      worktreeCards.leftBehind(batch, deep),
      worktreeCards.removeFailed(offer, deep, failure),
      worktreeCards.inTheWay(batch, deep, 'a file'),
      worktreeCards.notReopened(batch, failure),
      worktreeCards.notWhole(batch, deep, 'some-long-branch-name', paths),
      baseCards.lostUnreadable(batch, deep),
      ...(['waits', 'failed', 'not_shipped', 'not_joined'] as const).map((outcome) =>
        wrongBranchCard(batch, 'some-long-branch-name', deep, outcome),
      ),
      checkoutCards.dirty(batch, project, place, paths),
      checkoutCards.ignored(batch, project, place, paths),
      checkoutCards.checkedOut(batch, place, deep),
      checkoutCards.gone(batch, project, place),
      checkoutCards.lanesRunning(batch, project, place, 2),
      checkoutCards.failed(batch, project, place, failure),
      localBaseRedCard({
        projectId: h.project.id,
        branch: batch.baseBranch,
        commit: 'b'.repeat(40),
        keys: [hostile],
        logLink: null,
        waiting: 2,
      }),
      ...stops.map((stop) => prCards.catchUpStopped(batch, stop)),
      ...(['limit', 'no_change', 'no_log', 'no_cut'] as const).flatMap((reason) => [
        prCards.ciStopped(batch, reason, [job], 2, hostile),
        prCards.ciOutOfMoves(batch, reason, [job], 2),
      ]),
      prCards.noRunner(batch, [hostile], 3),
      prCards.baseRed({
        repo: 'o/r',
        branch: 'some-long-branch-name',
        checks: new Map([[hostile, BaseCheckState.Failing]]),
        waiting: [batch.prUrl],
      }),
      prCards.sharedFix({
        repo: 'o/r',
        branch: 'some-long-branch-name',
        fixes: [{ fix: 'u', checks: new Set([hostile]), waiting: new Map([['u', true]]) }],
      }),
      prCards.checksFailed(batch, [{ name: hostile, url: null }]),
      prCards.closed(batch),
      branchCards.checkedOut(batch, deep),
      branchCards.withoutBatch([{ branch: '10db/x', commits: [] }]),
      leftOutCards.notStarted(batch, attempt, 'why', true),
      leftOutCards.revertKept(batch, attempt, 'c'.repeat(40), 'why', BatchState.Open),
      leftOutCards.conflict(batch, attempt, paths),
      leftOutCards.markers(batch, attempt, paths),
      leftOutCards.failed(batch, attempt, hostile),
      leftOutCards.blocked(batch, attempt, paths),
      copyLandingCards.lockfileInCopy(batch, paths).card,
      copyLandingCards.gateChangedCopy(batch, paths, null).card,
      copyLandingCards.gitFilters(batch, paths).card,
      copyLandingCards.interruptedLanding(batch, paths, deep).card,
      handMadeCards.merged(deep, [{ path: deep, branch: hostile }]),
      handMadeCards.spotlight(deep),
    ];
    for (const card of cards) {
      expect(card.title.length).toBeLessThanOrEqual(CARD_TITLE_LIMIT);
      expect(card.title).not.toMatch(
        /Unmistakable|deep|\/|\n|\u202E|worktree|checkout|\blane|\bgate\b/i,
      );
      expect(card.title).not.toContain(batch.branch);
      const happened = card.brief?.happened;
      if (happened === undefined) continue;
      expect(happened.length).toBeLessThanOrEqual(SENTENCE_LIMIT);
      expect(happened).not.toMatch(/…$/);
      expect(happened).not.toMatch(/Unmistakable|\/|\n|\u202E/);
    }
  });
});
