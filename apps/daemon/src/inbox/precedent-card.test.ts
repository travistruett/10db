import {
  createTestStore,
  findOpenByFoldKey,
  getInboxItem,
  insertTask,
  insertWorkstream,
  listPrecedents,
  listTrustGrants,
  recordSkip,
  seedProject,
  transitionWorkstream,
  type Store,
} from '@10db/db';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PrecedentKind,
  SkipKind,
  SkipSource,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import type { CommittedFile } from '../folders';
import { silentLogger } from '../log';
import { precedentCandidates, precedentFor } from '../trust';
import { precedentAdvice } from './precedent-advice';
import { precedentFoldKey, refreshPrecedentCard } from './precedent-card';
import { createPrecedentService } from './precedent-service';
import { createInboxService } from './service';

let close: () => void;
let store: Store;
let clock: ManualClock;
beforeEach(() => {
  clock = new ManualClock(new Date());
  ({ store, close } = createTestStore(() => clock.now()));
});
afterEach(() => {
  close();
});

function setup(over: { repoPath?: string } = {}) {
  const project = seedProject(store, over);
  const runs: WorkstreamId[] = [];
  for (const title of ['Alpha', 'Beta']) {
    const task = store.write((ctx) =>
      insertTask(ctx, project.id, {
        title,
        description: '',
        acceptanceCriteria: ['x'],
        areas: ['api'],
      }),
    ).value;
    runs.push(
      store.write((ctx) =>
        insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
      ).value.id,
    );
  }
  const state = createStateStore(store, createEventBus());
  const service = createPrecedentService({
    state,
    clock,
    log: silentLogger,
    readerFor: () => null,
  });
  return { project, runs, state, clock, service };
}

let toolUse = 0;
function skip(
  run: WorkstreamId,
  programKey: string,
  summary: string,
  over: { source?: SkipSource } = {},
): void {
  toolUse += 1;
  store.write((ctx) =>
    recordSkip(ctx, {
      workstreamId: run,
      sessionId: null,
      toolName: 'Bash',
      toolUseId: `tu-${String(toolUse)}`,
      callKey: `ck-${String(toolUse)}`,
      summary,
      kind: SkipKind.Classifier,
      limit: null,
      reason: 'the judge was not sure',
      source: over.source ?? SkipSource.TendbJudge,
      programKey,
    }),
  );
}

/** Three keys of 10db's judge's doubt over two runs, and an auto mode key that has as many skips. */
function seed(runs: readonly WorkstreamId[]): void {
  const [a, b] = runs;
  if (a === undefined || b === undefined) throw new Error('two runs');
  for (const key of ['make t', 'pnpm test', 'node scripts/x.js']) {
    skip(a, key, `${key} one`);
    skip(a, key, `${key} two`);
    skip(b, key, `${key} three`);
  }
  for (const n of ['one', 'two', 'three'])
    skip(n === 'three' ? b : a, 'curl', `curl ${n}`, { source: SkipSource.AutoMode });
}

const openCard = (projectId: ProjectId) =>
  findOpenByFoldKey(store.db, projectId, precedentFoldKey(projectId));

describe('standing approvals proposed on one card', () => {
  it('exist only by the answer, never from an auto mode denial, and a declined kind can be approved again', async () => {
    const { project, runs, state, clock, service } = setup();
    seed(runs);
    const first = await precedentCandidates(store.db, project.id, clock.now(), null);
    expect(first.map((c) => c.programKey).sort()).toEqual([
      'make t',
      'node scripts/x.js',
      'pnpm test',
    ]);
    expect(first.find((c) => c.programKey === 'make t')).toMatchObject({
      scope: 'project',
      skips: 3,
      runCount: 2,
      taskCount: 2,
    });

    state.write((ctx) => {
      refreshPrecedentCard(ctx, project.id, first);
    });
    const card = openCard(project.id);
    if (card === undefined) throw new Error('the card is raised');
    expect(card.title).toBe('Stop skipping 3 kinds of command in demo? 9 skips in 6 runs');
    expect(card.body).not.toContain('curl');
    expect(listPrecedents(store.db, project.id)).toEqual([]);

    const answered = await service.answer(project.id, {
      kinds: [
        { programKey: 'make t', scope: 'project', choice: 'approve', kind: 'Run `make t`' },
        { programKey: 'pnpm test', scope: 'project', choice: 'keep_skipping' },
        { programKey: 'node scripts/x.js', scope: 'project', choice: 'report' },
      ],
    });
    const rows = listPrecedents(store.db, project.id);
    expect(rows.map((r) => [r.programKey, r.state, r.kind])).toEqual([
      ['make t', 'active', 'Run `make t`'],
      ['pnpm test', 'declined', expect.stringContaining('pnpm test')],
    ]);
    expect(listTrustGrants(store.db, project.id)).toEqual([]);
    expect(answered.candidates.map((c) => c.programKey)).toEqual(['node scripts/x.js']);
    const reworded = getInboxItem(store.db, card.id);
    expect(reworded.state).toBe('OPEN');
    expect(reworded.title).toBe('Stop skipping `node scripts/x.js` in demo? 3 skips in 2 runs');
    expect(reworded.body).toContain('Recommended: Keep Skipping.');
    expect(reworded.body).not.toContain('pnpm test');

    // A refresh computed before the answer writes after it: the answered kinds stay off.
    state.write((ctx) => {
      refreshPrecedentCard(ctx, project.id, first);
    });
    const afterStale = getInboxItem(store.db, card.id);
    expect(afterStale.title).toBe('Stop skipping `node scripts/x.js` in demo? 3 skips in 2 runs');
    expect(afterStale.body).toBe(reworded.body);

    // The same answer again changes nothing.
    const before = listPrecedents(store.db, project.id);
    await service.answer(project.id, {
      kinds: [
        { programKey: 'make t', scope: 'project', choice: 'approve', kind: 'Something else' },
        { programKey: 'pnpm test', scope: 'project', choice: 'approve' },
      ],
    });
    expect(listPrecedents(store.db, project.id)).toEqual(before);

    // A declined kind is approved again from Settings, days later: the judge is shown that day.
    const declined = before.find((r) => r.state === 'declined');
    if (declined === undefined) throw new Error('the declined row exists');
    expect(declined.approvedAt).toBeNull();
    clock.advance(19 * 86_400_000);
    const approved = await service.patch(project.id, declined.id, { state: 'active' });
    expect(approved).toMatchObject({ id: declined.id, state: 'active', conflicts: 0 });
    expect(approved.createdAt).toBe(declined.createdAt);
    expect(approved.approvedAt).toBe(clock.now().toISOString());
    expect(precedentFor([approved], approved.programKey, false, null, false)?.approved).toBe(
      clock.now().toISOString().slice(0, 10),
    );
    expect(listPrecedents(store.db, project.id).map((r) => r.state)).toEqual(['active', 'active']);
    expect(listTrustGrants(store.db, project.id)).toEqual([]);
  });

  // Value: protects=a kind of command a run reported itself blocked on is offered as a standing approval even
  // with one skip; fails_when=a run held with cause blocked no longer counts, as the removed failed-blocked
  // ending did; why_new=escaped bug: holding blocked runs removed the only writer of the blocked failure;
  // no_claim=the card's answers.
  it('offers a kind a run was held blocked on, whatever its skip count', async () => {
    const { project, runs, clock } = setup();
    const [a] = runs;
    if (a === undefined) throw new Error('a run');
    skip(a, 'make t', 'make t one');
    expect(await precedentCandidates(store.db, project.id, clock.now(), null)).toEqual([]);
    store.write((ctx) =>
      transitionWorkstream(ctx, a, { to: 'HELD', fence: null, reason: 'held: blocked' }),
    );
    const kept = await precedentCandidates(store.db, project.id, clock.now(), null);
    expect(kept.map((c) => c.programKey)).toEqual(['make t']);
  });

  it('stays dismissed over a restart until a new skip of the kind arrives', async () => {
    const { project, runs, state, clock, service } = setup();
    const [a, b] = runs;
    if (a === undefined || b === undefined) throw new Error('two runs');
    for (const n of ['one', 'two']) skip(a, 'make t', `make t ${n}`);
    skip(b, 'make t', 'make t three');
    await service.refresh(project.id);
    const first = openCard(project.id);
    if (first === undefined) throw new Error('the card is raised');

    clock.advance(60_000);
    const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
    inbox.answer(first.id, { choice: 'dismissed' });
    expect(openCard(project.id)).toBeUndefined();

    // The start-up sweep sees the same skips and raises nothing.
    clock.advance(60_000);
    await service.refresh(project.id);
    expect(openCard(project.id)).toBeUndefined();

    // A skip after the dismissal raises the card again.
    clock.advance(60_000);
    skip(a, 'make t', 'make t four');
    await service.refresh(project.id);
    const again = openCard(project.id);
    expect(again?.id).not.toBe(first.id);
    expect(again?.title).toContain('4 skips');
  });

  it('offers no key the store would refuse, and a default kind that always fits', async () => {
    const { project, runs, service } = setup();
    const [a, b] = runs;
    if (a === undefined || b === undefined) throw new Error('two runs');
    const deep = `node ${'scripts/deep/'.repeat(20)}run.js`;
    const keys = [deep, 'make $defaults', `node ${'x'.repeat(320)}`];
    for (const key of keys) {
      skip(a, key, `${key} one`);
      skip(a, key, `${key} two`);
      skip(b, key, `${key} three`);
    }
    const offered = await precedentCandidates(store.db, project.id, clock.now(), null);
    expect(offered.map((c) => c.programKey)).toEqual([deep]);
    for (const candidate of offered) {
      expect(PrecedentKind.safeParse(candidate.kind).success).toBe(true);
    }
    await service.answer(project.id, {
      kinds: [{ programKey: deep, scope: 'project', choice: 'approve' }],
    });
    expect(listPrecedents(store.db, project.id).map((r) => r.programKey)).toEqual([deep]);
  });

  // Value: protects=the recommendation weighs all 10db read of what a kind runs; fails_when=a make variable, a
  // package.json script line, text past the card's excerpt, a script too big to read or a call nobody read is
  // left out and the kind is recommended Approve; why_new=core: permissions, Approve writes a standing approval
  // in one click; no_claim=that a fully read script is safe, which the judge still decides call by call.
  it('recommends from the whole reading of what each kind runs', async () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'precedent-reading-')));
    try {
      writeFileSync(
        join(repo, 'package.json'),
        JSON.stringify({ scripts: { test: 'docker compose run web vitest' } }),
      );
      const files: Record<string, CommittedFile> = {
        Makefile: {
          kind: 'same',
          text: [
            'RUN = docker compose exec api',
            'test-api:',
            '\t$(RUN) pytest',
            'test-big:',
            '\t./big.sh',
            'e2e:',
            '\tcd web && npm run e2e',
            'test-long:',
            ...Array.from({ length: 300 }, () => '\techo checking'),
            '\tdocker ps',
            'lint:',
            '\tpnpm exec eslint .',
            '',
          ].join('\n'),
        },
        'big.sh': { kind: 'same', text: `# ${'x'.repeat(17 * 1024)}\n` },
        'package.json': {
          kind: 'same',
          text: JSON.stringify({ scripts: { test: 'docker compose run web vitest' } }),
        },
      };
      const read = (path: string): Promise<CommittedFile> =>
        Promise.resolve(files[path] ?? { kind: 'absent' });
      const { project, runs } = setup({ repoPath: repo });
      const [a, b] = runs;
      if (a === undefined || b === undefined) throw new Error('two runs');
      const keys = [
        'make test-api',
        'make test-big',
        'make e2e',
        'make test-long',
        'make lint',
        'pnpm test',
      ];
      for (const key of keys) for (const run of [a, a, b]) skip(run, key, key);
      const offered = await precedentCandidates(store.db, project.id, clock.now(), read);
      const advice = Object.fromEntries(
        offered.map((c) => [c.programKey, precedentAdvice(c).advice]),
      );
      const docker = {
        choice: 'keep_skipping',
        reason: "Its script uses Docker, which is outside the task's copy.",
      };
      const partly = {
        choice: 'keep_skipping',
        reason: "10db could read only part of what it runs, so it can't tell what the rest does.",
      };
      expect(advice).toEqual({
        'make test-api': docker,
        'make test-big': partly,
        'make e2e': partly,
        'make test-long': docker,
        'make lint': {
          choice: 'approve',
          reason:
            'An everyday check: 10db read all it runs, and nothing there reaches outside the project.',
        },
        'pnpm test': docker,
      });
      expect(offered.find((c) => c.programKey === 'make test-long')?.runs).not.toContain('docker');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
