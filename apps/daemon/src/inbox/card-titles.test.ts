import {
  briefOf,
  HazardEntryKind,
  mintId,
  WorkstreamFailure,
  type McpServerReview,
} from '@10db/contracts';
import { createTestStore, listInbox, seedProject } from '@10db/db';
import { describe, expect, it, onTestFinished } from 'vitest';
import { gitRefusalWords } from '../daemon';
import { createEventBus, createStateStore } from '../events';
import { GitTrustError, GitTrustFailure } from '../git';
import { DEADLOCK_TITLE } from '../mcp';
import { CARD_SENTENCE_LIMIT, CARD_TITLE_LIMIT, fitSentence } from './card-words';
import { raiseDockerMayBeNeededNote } from './docker-card';
import { failedTitle } from './failure-words';
import { hazardRemovalCard } from './hazard-card';
import { requestMcpApproval } from './mcp-approval';
import { raisePassLocalhostCard } from './pass-localhost-card';
import { createInboxService } from './service';
import { raiseNoSignInOffer } from './sign-in-card';
import {
  foreignBrief,
  foreignBulkBrief,
  foreignBulkTitle,
  guardrailStrayBrief,
  strayBrief,
  strayBulkBrief,
  strayBulkTitle,
  STRAY_TITLE,
} from './stray-words';
import { unprovenCardFields, UnprovenWhy } from './out-of-moves-card';

/** Text no card's own words may carry: a task's title, a deep path, a hidden character, a cut-off end. */
const LONG_TASK = `Replace the legacy webhook retry queue ${'and move the nightly invoice export '.repeat(8)}`;
const DEEP_PATH =
  '/Users/someone/Notes/Work/2026/Q4/planning/vendor-contracts/acme-renewal-notes.md';

/** A card's title and sentence obey the words' rules whatever its writer was given. */
function expectPlain(card: { readonly title: string; readonly happened?: string | null }): void {
  expect(card.title.length).toBeLessThanOrEqual(CARD_TITLE_LIMIT);
  expect(card.title).not.toMatch(/[\n\u202E]/);
  expect(card.title).not.toContain(LONG_TASK.slice(0, 30));
  expect(card.title).not.toContain(DEEP_PATH);
  if (card.happened == null) return;
  expect(card.happened.length).toBeLessThanOrEqual(CARD_SENTENCE_LIMIT);
  expect(card.happened).not.toMatch(/…$/);
  expect(card.happened).not.toContain(LONG_TASK.slice(0, 30));
}

// Value: protects=the title of every card a writer in this module words stays one short line that names no task
// and no deep path, and its sentence is never cut; fails_when=a writer puts the task's title, a path or an error in
// its title or sentence, or runs past the limits; why_new=pure rule table of the cards' words; no_claim=that each
// card reads well.
describe('the words of cards', () => {
  it('the failed card says what failed, and asks only when an answer is yes to it', () => {
    for (const kind of [...Object.values(WorkstreamFailure), undefined])
      // A run again with a note is offered only to a task that made no changes.
      for (const ask of kind === WorkstreamFailure.NothingBuilt
        ? (['change', null] as const)
        : (['retry', 'more', null] as const)) {
        const title = failedTitle({ kind, timedOutOnly: false, ask });
        expectPlain({ title });
        expect(title.endsWith('?')).toBe(ask !== null);
      }
  });

  it('a sentence too long for a card ends at a clause or a whole word, never in an ellipsis', () => {
    for (const sentence of [
      `A review found a blocker: ${LONG_TASK}`,
      `The agent wants to read ${DEEP_PATH}${'/deeper'.repeat(20)}, outside its folder.`,
      `It said: ${'it cannot go on without the staging key '.repeat(6)}`,
      'x'.repeat(300),
    ])
      expectPlain({ title: 'A title', happened: fitSentence(sentence) });
    expect(fitSentence(`A review found a blocker: ${LONG_TASK}`)).toBe('A review found a blocker.');
  });

  it('the stray-write cards name no file in their title and keep their sentence whole', () => {
    // A file name past what a sentence holds, a line break and a hidden character in a path.
    const paths = [DEEP_PATH, `${LONG_TASK}.md`, 'a\nb.md', 'x\u202Ey.md', 'AGENTS.md'];
    expectPlain({ title: STRAY_TITLE });
    for (const count of [2, 9999]) {
      expectPlain({ title: strayBulkTitle(count), happened: strayBulkBrief(count).happened });
      expectPlain({ title: foreignBulkTitle(count), happened: foreignBulkBrief(count).happened });
    }
    for (const rel of paths)
      for (const brief of [
        strayBrief(rel, true),
        foreignBrief(rel),
        guardrailStrayBrief('git guard', rel),
      ])
        expectPlain({ title: STRAY_TITLE, happened: brief.happened });
  });

  it("a refusal of the daemon's git has a fixed title and sentence whatever it names", () => {
    const pin = {
      gitDir: `/${LONG_TASK}/.git`,
      commonDir: `/${LONG_TASK}/.git`,
      id: '1:1/1:1',
      fetchUrl: null,
      pushUrl: null,
    };
    const repo = `/${DEEP_PATH}`;
    const details = [
      { kind: GitTrustFailure.Config, keys: [{ key: LONG_TASK, file: DEEP_PATH }] },
      { kind: GitTrustFailure.Moved, pinned: DEEP_PATH, found: DEEP_PATH, pin, candidate: pin },
      { kind: GitTrustFailure.Writable, gitDir: DEEP_PATH },
      { kind: GitTrustFailure.Branch, expected: LONG_TASK, found: null, committed: true },
      { kind: GitTrustFailure.Branch, expected: LONG_TASK, found: LONG_TASK, committed: false },
      { kind: GitTrustFailure.Ref, ref: LONG_TASK, reason: 'symbolic' },
      { kind: GitTrustFailure.Ref, ref: LONG_TASK, reason: 'raced' },
      { kind: GitTrustFailure.Alternates, file: DEEP_PATH },
      { kind: GitTrustFailure.Attributes, file: DEEP_PATH },
      {
        kind: GitTrustFailure.Origin,
        direction: 'push',
        pinned: null,
        found: LONG_TASK,
        candidate: pin,
      },
      { kind: GitTrustFailure.Remote, direction: 'fetch', why: LONG_TASK },
      { kind: GitTrustFailure.Filter, paths: [{ path: DEEP_PATH, filter: LONG_TASK }] },
      { kind: GitTrustFailure.Embedded, path: DEEP_PATH },
      { kind: GitTrustFailure.Unpinned },
    ] as const;
    for (const detail of details) {
      const words = gitRefusalWords(new GitTrustError(repo, detail), false);
      expectPlain({ title: words.title, happened: words.brief.happened });
    }
    expectPlain({ title: DEADLOCK_TITLE });
  });

  it('the project, server and hook cards stay short for a project and a server named at length', () => {
    const { store, close } = createTestStore();
    onTestFinished(close);
    const inbox = createInboxService({
      state: createStateStore(store, createEventBus()),
      onParkedAnswer: () => undefined,
    });
    const project = seedProject(store, { name: LONG_TASK });
    const named = { id: project.id, name: project.name };
    const server: McpServerReview = {
      name: LONG_TASK,
      configHash: 'c'.repeat(64),
      transport: 'http',
      command: null,
      args: [],
      url: 'https://docs.example/mcp',
      env: [],
      headers: [],
      variables: [],
      sensitive: [],
      hosts: [],
    };
    const removal = {
      hazard: 'migrations',
      kind: HazardEntryKind.Glob,
      value: DEEP_PATH,
      reason: LONG_TASK,
      evidence: { file: DEEP_PATH },
    };
    raiseDockerMayBeNeededNote({ inbox }, { project: named });
    raisePassLocalhostCard({ inbox }, named);
    requestMcpApproval(inbox, project.id, server);
    inbox.flag(hazardRemovalCard(named, [removal]));
    inbox.flag(hazardRemovalCard(named, [removal, removal, removal]));
    raiseNoSignInOffer({ state: createStateStore(store, createEventBus()), inbox }, project.id);
    const cards = listInbox(store.db);
    expect(cards.length).toBeGreaterThanOrEqual(5);
    for (const card of cards) {
      const happened = briefOf(card)?.happened ?? null;
      expectPlain({ title: card.title, happened });
    }
  });

  it("the unproven card counts its checks and carries none of the task's or the check's words", () => {
    const hostile = `${LONG_TASK}\n\u202E${DEEP_PATH} ${'h'.repeat(253)}.example`;
    for (const why of Object.values(UnprovenWhy))
      for (const rows of [1, 3]) {
        const card = unprovenCardFields(
          Array.from({ length: rows }, () => ({
            workstreamId: mintId('Workstream'),
            taskTitle: hostile,
            why,
            attempts: why === UnprovenWhy.RoundsSpent ? 3 : null,
            criteria: [{ criterion: hostile, note: hostile }],
          })),
        );
        expectPlain({ title: card.title, happened: card.brief.happened });
        expect(card.title.endsWith('?')).toBe(true);
      }
  });

  // Each module's writers are added below as their own `it`, given LONG_TASK and DEEP_PATH as inputs.
});
