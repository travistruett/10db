import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  EvidenceKind,
  InboxKind,
  McpToolName,
  McpToolOutputs,
  MIGRATIONS_RENUMBERED_NOTICE_KEY,
  MIGRATIONS_UNCARRIED_NOTICE_KEY,
  WatchpointChoice,
  WatchpointFileStatus,
  WatchpointLoudness,
  WatchpointReadVerdict,
  type WatchpointHit,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getTask,
  insertBatch,
  insertEvidence,
  listEvidence,
  listInbox,
  listToolOpResults,
  listWorkstreams,
  patchWorkstream,
  setBatchNotice,
  transitionBatch,
} from '@10db/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInboxService } from '../inbox';
import { announceWatchpointReading, applyReadAllowedAnswer, projectReadActs } from '../watchpoints';
import { DEFAULT_RUNNER_LIMITS } from '../runner';
import { silentLogger } from '../log';
import { createGateRunner, type GateRunner, type Hold, HoldKind } from '../verify';
import type { BaseUpdate, BaseUpdates, MigrationsBase, MigrationsBaseTake } from '../delivery';
import type { FakeScriptBook } from '../sessions';
import { handoffArgs, isolatedGitEnv, tempDir, waitFor, type TempDir } from '../../test/fixtures';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { noticesPosted } from '../../test/notices-posted';
import { write, commit, turn, runnerScenario } from '../../test/runner-scenario';

let engine: TestEngine;
const { ws } = runnerScenario(() => engine);

const HELD_SINCE = new Date('2026-11-14T00:49:40.000Z');

/**
 * A hold the test opens and closes, as the load guard and an update's drain do: it holds from the
 * start unless told otherwise. `asked` lists every wait on it, and `parked` those still waiting.
 */
function fakeHold(holdingAtFirst = true) {
  let holding = holdingAtFirst;
  const waiting = new Set<() => void>();
  const asked: (AbortSignal | undefined)[] = [];
  return {
    asked,
    parked: () => waiting.size,
    begin: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      for (const open of [...waiting]) open();
    },
    hold: {
      holding: () => holding,
      reason: () => (holding ? { kind: HoldKind.Overload, since: HELD_SINCE } : null),
      untilClear: (signal?: AbortSignal) => {
        asked.push(signal);
        if (!holding) return Promise.resolve(true);
        return new Promise<boolean>((resolve) => {
          const open = (): void => {
            waiting.delete(open);
            resolve(true);
          };
          waiting.add(open);
          signal?.addEventListener('abort', () => {
            waiting.delete(open);
            resolve(false);
          });
        });
      },
    },
  };
}

describe('a worktree batch two tasks share', () => {
  let worktrees: TempDir | null = null;
  afterEach(() => {
    worktrees?.cleanup();
    worktrees = null;
  });

  it("a task's watchpoints read only its own commits, not a sibling's", async () => {
    const book: FakeScriptBook = {
      // Beta's first gate fails, so its run starts before Alpha's migration and reads after it.
      Beta: [[turn], [write('src/ui/beta.txt'), commit('op-wt-own-b1', ['src/ui/beta.txt']), turn]],
      Alpha: [
        [
          write('src/api/migrations/0001_x.sql'),
          commit('op-wt-own-a1', ['src/api/migrations/0001_x.sql']),
          turn,
        ],
      ],
    };
    engine = await createTestEngine(book, {
      workspaceMode: 'worktree',
      delivery: 'pull_request',
      prTitlePrefix: 'feat(app)',
      gateCommand: 'test -f src/ui/beta.txt -o -f src/api/migrations/0001_x.sql',
    });
    worktrees = tempDir('runner-shared-worktree');
    const path = join(worktrees.path, 'wt');
    execFileSync('git', ['-C', engine.repoPath, 'worktree', 'add', '-q', '-b', 'batch/two', path], {
      env: isolatedGitEnv(),
      stdio: 'pipe',
    });
    const batch = engine.state.write((ctx) => {
      const inserted = insertBatch(ctx, {
        projectId: engine.project.id,
        title: 'Two tasks',
        baseBranch: 'main',
        worktreePath: realpathSync(path),
      });
      return transitionBatch(ctx, inserted.id, {
        to: 'OPEN',
        patch: { branch: 'batch/two', baseSha: 'x' },
      });
    });
    const beta = engine.addTask('Beta', ['ui'], [], undefined, batch.id).workstream;
    engine.launch(beta.id);
    await engine.runner.idle();
    expect(ws(beta.id).state).toBe('QUEUED');
    const alpha = engine.addTask(
      'Alpha',
      ['api', 'migrations'],
      [],
      undefined,
      batch.id,
    ).workstream;
    engine.launch(alpha.id);
    await engine.runner.idle();
    engine.launch(beta.id);
    await engine.runner.idle();
    const readings = listEvidence(engine.store.db, beta.id).filter(
      (e) => e.kind === EvidenceKind.Watchpoint,
    );
    // Alpha's own reading still holds its migration.
    expect(listEvidence(engine.store.db, alpha.id).map((e) => e.summary)).toContain(
      '1 file under 1 watchpoint.',
    );
    expect(readings.map((e) => JSON.stringify(e.detail))).not.toContainEqual(
      expect.stringContaining('migrations'),
    );
    const cards = listInbox(engine.store.db, {}).filter(
      (item) =>
        item.kind === InboxKind.Watchpoint && item.targets.some((t) => t.workstreamId === beta.id),
    );
    expect(cards).toEqual([]);
    expect(ws(beta.id).state).toBe('DONE');
  });

  it("a task's review is shown only its own commits, with a sibling's out of scope", async () => {
    const complete = { opId: 'op-wt-rev-b2', summary: 'Looks right.', verdict: 'approve' };
    const book: FakeScriptBook = {
      // Beta's first gate fails, so its run starts before Alpha's commit and reviews after it.
      Beta: [
        [turn],
        [write('src/ui/beta.txt'), commit('op-wt-rev-b1', ['src/ui/beta.txt']), turn],
        [{ do: 'mcp', tool: 'complete_step', args: complete }, turn],
      ],
      Alpha: [[write('src/api/alpha.txt'), commit('op-wt-rev-a1', ['src/api/alpha.txt']), turn]],
    };
    engine = await createTestEngine(book, {
      workspaceMode: 'worktree',
      delivery: 'pull_request',
      prTitlePrefix: 'feat(app)',
      gateCommand: 'test -f src/ui/beta.txt -o -f src/api/alpha.txt',
    });
    worktrees = tempDir('runner-shared-review');
    const path = join(worktrees.path, 'wt');
    execFileSync('git', ['-C', engine.repoPath, 'worktree', 'add', '-q', '-b', 'batch/two', path], {
      env: isolatedGitEnv(),
      stdio: 'pipe',
    });
    const batch = engine.state.write((ctx) => {
      const inserted = insertBatch(ctx, {
        projectId: engine.project.id,
        title: 'Two tasks',
        baseBranch: 'main',
        worktreePath: realpathSync(path),
      });
      return transitionBatch(ctx, inserted.id, {
        to: 'OPEN',
        patch: { branch: 'batch/two', baseSha: 'x' },
      });
    });
    const beta = engine.addTask('Beta', ['ui'], [], { flow: 'standard' }, batch.id).workstream;
    engine.launch(beta.id);
    await engine.runner.idle();
    expect(ws(beta.id).state).toBe('QUEUED');
    const alpha = engine.addTask('Alpha', ['api'], [], undefined, batch.id).workstream;
    engine.launch(alpha.id);
    await engine.runner.idle();
    for (let i = 0; i < 3 && ws(beta.id).state !== 'DONE'; i += 1) {
      engine.launch(beta.id);
      await engine.runner.idle();
    }
    expect(ws(beta.id).state).toBe('DONE');
    const shaOf = (id: WorkstreamId): string => {
      const [result] = listToolOpResults(engine.store.db, id, McpToolName.Commit);
      return McpToolOutputs.commit.parse(result).sha;
    };
    const own = shaOf(beta.id);
    const sibling = shaOf(alpha.id);
    const review = engine.adapter.prompts.find((p) =>
      p.prompt.includes('Your step: 2 of 2, review'),
    )?.prompt;
    expect(review).toContain(own.slice(0, 12));
    expect(review).toContain('out of scope');
    expect(review).not.toContain(sibling.slice(0, 12));
  });

  it('a run is asked once about a watchpoint the builder answered, however many steps read it', async () => {
    engine = await createTestEngine({});
    const { workstream } = engine.addTask('Alpha', ['api']);
    const task = getTask(engine.store.db, workstream.taskId);
    const hit = (key: string, path: string) => ({
      watchpoint: {
        key,
        label: key,
        why: 'why',
        guidance: 'check',
        loudness: WatchpointLoudness.Ask,
      },
      files: [
        {
          path,
          status: WatchpointFileStatus.Added,
          added: 1,
          removed: 0,
          patch: '',
          clipped: false,
        },
      ],
    });
    const announce = (hits: ReturnType<typeof hit>[]) => {
      engine.state.write((ctx) => {
        announceWatchpointReading(ctx, {
          workstreamId: workstream.id,
          projectId: engine.project.id,
          taskId: task.id,
          taskTitle: task.title,
          detail: { hits, head: 'h', skipped: null },
          landing: null,
        });
      });
    };
    const looks = () =>
      listInbox(engine.store.db, {}).filter(
        (item) =>
          item.kind === InboxKind.Watchpoint &&
          item.targets.some((t) => t.workstreamId === workstream.id),
      );
    const migration = hit('migrations', 'src/api/migrations/0001_x.sql');
    announce([migration]);
    const [first] = looks();
    if (first === undefined) throw new Error('no Look card');
    engine.inbox.answer(first.id, { choice: WatchpointChoice.LooksRight });
    // The next steps read the same change.
    announce([migration]);
    announce([migration]);
    expect(looks()).toHaveLength(1);
    // A watchpoint no answered card named is still asked about, alone.
    announce([migration, hit('contracts', 'src/api/contracts/x.ts')]);
    const later = looks().filter((item) => item.id !== first.id);
    expect(later.map((item) => item.detail)).toEqual([
      { watchpoints: [{ key: 'contracts', label: 'contracts' }] },
    ]);
  });

  it("an Ask hit the judge's acting read found clean is a notice with no card, and a finding is a card", async () => {
    engine = await createTestEngine({});
    const { workstream } = engine.addTask('Alpha', ['api']);
    const task = getTask(engine.store.db, workstream.taskId);
    const hit = (key: string): WatchpointHit => ({
      watchpoint: {
        key,
        label: key,
        why: 'why',
        guidance: 'check',
        loudness: WatchpointLoudness.Ask,
      },
      files: [
        {
          path: `src/api/${key}.ts`,
          status: WatchpointFileStatus.Added,
          added: 1,
          removed: 0,
          patch: '',
          clipped: false,
        },
      ],
    });
    const read = (key: string, verdict: WatchpointReadVerdict, acted: boolean) => ({
      key,
      verdict,
      meets: 0.5,
      destructive: 0.5,
      acted,
    });
    const announce = (reads: ReturnType<typeof read>[]) => {
      engine.state.write((ctx) => {
        announceWatchpointReading(ctx, {
          workstreamId: workstream.id,
          projectId: engine.project.id,
          taskId: task.id,
          taskTitle: task.title,
          detail: { hits: reads.map((r) => hit(r.key)), reads, head: 'h', skipped: null },
          landing: null,
        });
      });
    };
    const looks = () =>
      listInbox(engine.store.db, {}).filter((item) => item.kind === InboxKind.Watchpoint);

    announce([read('clean', WatchpointReadVerdict.Clean, true)]);
    expect(looks()).toEqual([]);
    expect(noticesPosted(engine.store.db)).toMatchObject([
      { key: `watchpoint:${workstream.id}`, line: 'Alpha touched clean' },
    ]);

    // Clean beside a finding: one card naming only the finding. The same clean read kept in shadow is today's card.
    announce([
      read('clean', WatchpointReadVerdict.Clean, true),
      read('risky', WatchpointReadVerdict.Finding, true),
    ]);
    expect(looks().map((item) => item.detail)).toMatchObject([
      { watchpoints: [{ key: 'risky', label: 'risky' }] },
    ]);
    announce([read('clean', WatchpointReadVerdict.Clean, false)]);
    expect(looks().map((item) => item.detail)).toMatchObject([
      { watchpoints: [{ key: 'clean', label: 'clean' }] },
    ]);
  });

  it('a clean read the builder sent back keeps the read in shadow after its week and raises one card, and the answer acts on it', async () => {
    engine = await createTestEngine({});
    const { workstream } = engine.addTask('Alpha', ['api']);
    const task = getTask(engine.store.db, workstream.taskId);
    const hit: WatchpointHit = {
      watchpoint: {
        key: 'contracts',
        label: 'Contracts',
        why: 'why',
        guidance: 'check',
        loudness: WatchpointLoudness.Ask,
      },
      files: [
        {
          path: 'src/api/contracts/x.ts',
          status: WatchpointFileStatus.Added,
          added: 1,
          removed: 0,
          patch: '',
          clipped: false,
        },
      ],
    };
    const detail = {
      hits: [hit],
      reads: [
        {
          key: 'contracts',
          verdict: WatchpointReadVerdict.Clean,
          meets: 0.95,
          destructive: 0.05,
          acted: false,
        },
      ],
      head: 'h',
      skipped: null,
    };
    const announce = () => {
      engine.state.write((ctx) => {
        announceWatchpointReading(ctx, {
          workstreamId: workstream.id,
          projectId: engine.project.id,
          taskId: task.id,
          taskTitle: task.title,
          detail,
          landing: null,
        });
      });
    };
    const open = (kind: InboxKind) =>
      listInbox(engine.store.db, { states: ['OPEN'] }).filter((item) => item.kind === kind);
    // The read, kept in shadow, called the change clean; its Look card is today's, and the builder sent it back.
    engine.state.write((ctx) => {
      insertEvidence(ctx, {
        workstreamId: workstream.id,
        kind: EvidenceKind.Watchpoint,
        command: null,
        exitCode: null,
        summary: '1 file under 1 watchpoint.',
        logPath: null,
        commitShas: [],
        detail,
      });
    });
    announce();
    const [look] = open(InboxKind.Watchpoint);
    if (look === undefined) throw new Error('no Look card');
    engine.inbox.answer(look.id, { choice: WatchpointChoice.SendBack, note: 'Not friendly.' });

    // Inside the shadow week the disagreement is only counted.
    announce();
    expect(open(InboxKind.Flag)).toEqual([]);
    expect(projectReadActs(engine.store.db, engine.project.id, engine.clock.now()).acts).toBe(
      false,
    );

    engine.clock.advance(8 * 24 * 60 * 60 * 1000);
    announce();
    announce();
    const [card] = open(InboxKind.Flag);
    expect(open(InboxKind.Flag)).toHaveLength(1);
    expect(card).toMatchObject({
      title: 'The judge read 1 watchpoint change as clean that you sent back',
      options: [{ label: 'Let It Act' }, { label: 'Keep Asking Me' }],
    });
    expect(card?.body).toContain('Contracts, in "Alpha"');
    expect(projectReadActs(engine.store.db, engine.project.id, engine.clock.now())).toEqual({
      acts: false,
      ask: true,
    });

    const answering = createInboxService({
      state: engine.state,
      onParkedAnswer: () => undefined,
      onFlagAnswerInWrite: (ctx, item, answer) => {
        applyReadAllowedAnswer(ctx, item, answer);
        return undefined;
      },
    });
    if (card === undefined) throw new Error('no disagreement card');
    answering.answer(card.id, { choice: 'Let It Act' });
    expect(projectReadActs(engine.store.db, engine.project.id, engine.clock.now())).toEqual({
      acts: true,
      ask: false,
    });
    expect(open(InboxKind.Flag)).toEqual([]);
  });
});

describe('the base merge leaving conflict markers in a task that used its fix attempts', () => {
  const conflicted: BaseUpdate = {
    kind: 'conflicted',
    base: 'abc',
    paths: ['README.md'],
    note: 'markers',
  };

  /**
   * A batch task whose step has used its fix attempts when its lane launches, and whose gate meets
   * `answers` in turn, then an up-to-date branch.
   */
  async function usedUp(answers: BaseUpdate[], script: FakeScriptBook['Alpha']) {
    const baseUpdates: BaseUpdates = {
      beforeGate: () => Promise.resolve(answers.shift() ?? { kind: 'up_to_date', note: null }),
      gate: (_batchId, _signal, go) => go(),
      holdsBase: () => Promise.resolve(true),
      atLaunch: (batchId) => {
        engine.state.write((ctx) => {
          for (const w of listWorkstreams(ctx.tx, { batchId }))
            patchWorkstream(ctx, w.id, null, { attempt: DEFAULT_RUNNER_LIMITS.maxFixAttempts });
        });
        return Promise.resolve({ kind: 'up_to_date', note: null });
      },
    };
    engine = await createTestEngine({ Alpha: script }, {}, { baseUpdates });
    const batch = engine.state.write((ctx) =>
      insertBatch(ctx, { projectId: engine.project.id, title: 'Greetings', baseBranch: 'main' }),
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], undefined, batch.id);
    engine.launch(workstream.id);
    await engine.runner.idle();
    return workstream;
  }

  it('is told which of its migrations the merge of its base renumbered, when the next session starts', async () => {
    const notice = {
      key: MIGRATIONS_RENUMBERED_NOTICE_KEY,
      tone: 'info',
      line: '1 of this batch migrations was renumbered',
      body: "- 0042_x → 0043_x\n\nDocs that name a renumbered migration are the lane's to fix",
    } as const;
    const answers: BaseUpdate[] = [conflicted];
    const baseUpdates: BaseUpdates = {
      beforeGate: (batchId) => {
        engine.state.write((c) => {
          setBatchNotice(c, batchId, notice);
        });
        return Promise.resolve(answers.shift() ?? { kind: 'up_to_date', note: null });
      },
      gate: (_batchId, _signal, go) => go(),
      holdsBase: () => Promise.resolve(true),
      atLaunch: () => Promise.resolve({ kind: 'up_to_date', note: null }),
    };
    engine = await createTestEngine({ Alpha: [[turn], [turn]] }, {}, { baseUpdates });
    const batch = engine.state.write((ctx) =>
      insertBatch(ctx, { projectId: engine.project.id, title: 'Greetings', baseBranch: 'main' }),
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], undefined, batch.id);
    engine.launch(workstream.id);
    await engine.runner.idle();
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.adapter.prompts[0]?.prompt).not.toContain('0042_x');
    expect(engine.adapter.prompts[1]?.prompt).toContain(notice.body);
  });

  it("is not told to re-create migrations when the lost-migrations notice's list can't be read", async () => {
    const notice = {
      key: MIGRATIONS_UNCARRIED_NOTICE_KEY,
      tone: 'warning',
      line: '1 of this batch migrations was lost',
      body: 'The lane re-creates each after the base',
    } as const;
    const baseUpdates: BaseUpdates = {
      beforeGate: (batchId) => {
        engine.state.write((c) => {
          setBatchNotice(c, batchId, notice);
        });
        return Promise.resolve(conflicted);
      },
      gate: (_batchId, _signal, go) => go(),
      holdsBase: () => Promise.resolve(true),
      atLaunch: () => Promise.resolve({ kind: 'up_to_date', note: null }),
    };
    engine = await createTestEngine({ Alpha: [[turn], [turn]] }, {}, { baseUpdates });
    const batch = engine.state.write((ctx) =>
      insertBatch(ctx, { projectId: engine.project.id, title: 'Greetings', baseBranch: 'main' }),
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], undefined, batch.id);
    engine.launch(workstream.id);
    await engine.runner.idle();
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.adapter.prompts[1]?.prompt).toContain("won't clear this notice");
    expect(engine.adapter.prompts[1]?.prompt).not.toContain(notice.body);
  });

  it('still gets a session that resolves the markers, rather than failing before any merge session ran', async () => {
    const workstream = await usedUp(
      [conflicted, { kind: 'merged', base: 'abc', head: 'def', note: null }],
      [[turn], [turn]],
    );
    expect(ws(workstream.id).failureReason).toBeNull();
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      nextAction: { kind: 'merge', base: 'origin/main', paths: ['README.md'] },
    });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.adapter.prompts[1]?.prompt).toContain('10db merged origin/main into your branch');
    expect(ws(workstream.id).state).toBe('DONE');
  });

  it('fails once that session left the markers again', async () => {
    const workstream = await usedUp([conflicted, conflicted, conflicted], [[turn], [turn], [turn]]);
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('FAILED');
    expect(engine.adapter.prompts).toHaveLength(2);
    expect(ws(workstream.id).failureReason).toContain('README.md');
    expect(ws(workstream.id).failureReason).toContain('retry limit');
    expect(ws(workstream.id).failureReason).toContain('still in README.md');
    expect(ws(workstream.id).failureKind).toBe('retry_limit');
  });

  it('gives a new base merge after the merge session one more, then does not say its markers are still there', async () => {
    const fresh: BaseUpdate = { ...conflicted, fresh: true };
    const workstream = await usedUp([conflicted, fresh, fresh], [[turn], [turn], [turn]]);
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', nextAction: { kind: 'merge' } });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('FAILED');
    expect(engine.adapter.prompts).toHaveLength(3);
    const reason = ws(workstream.id).failureReason ?? '';
    expect(reason).toContain('README.md');
    expect(reason).toContain('retry limit');
    expect(reason).not.toContain('still');
    expect(reason).toMatch(/new|again/);
  });

  it('counts only the sessions the step used when it ends the merge session with uncommitted changes', async () => {
    const workstream = await usedUp([conflicted], [[turn], [write('src/api/a.txt'), turn]]);
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('FAILED');
    const limit = DEFAULT_RUNNER_LIMITS.maxFixAttempts;
    const reason = ws(workstream.id).failureReason ?? '';
    expect(reason).toContain('uncommitted changes');
    // The attempt is now limit + 2, but only limit + 1 sessions (fix attempts and the merge) ran.
    expect(reason).not.toContain(`${String(limit + 2)} times`);
    expect(reason).toContain(`after ${String(limit + 1)} fix attempts and merge sessions`);
  });
});

describe('the base before a task that holds the migrations hazard from its start', () => {
  /** Answers `answer`, recording each ask and how many sessions had started by then. */
  function recordingMigrationsBase(answer: MigrationsBaseTake) {
    const asked: { id: WorkstreamId; sessions: number }[] = [];
    const migrationsBase: MigrationsBase = {
      take: (id) => {
        asked.push({ id, sessions: engine.adapter.prompts.length });
        return Promise.resolve(answer);
      },
    };
    return { asked, migrationsBase };
  }

  async function run(migrationsBase: MigrationsBase, areas: string[], more: FakeScriptBook = {}) {
    engine = await createTestEngine({ Alpha: [[turn]], ...more }, {}, { migrationsBase });
    const { workstream } = engine.addTask('Alpha', areas);
    engine.launch(workstream.id);
    await engine.runner.idle();
    return workstream;
  }

  it('is brought in before its first session, which keeps the hazard, and is not asked for a task without the hazard', async () => {
    const { asked, migrationsBase } = recordingMigrationsBase({ kind: 'ready' });
    const workstream = await run(migrationsBase, ['api', 'migrations'], { Beta: [[turn]] });
    expect(asked).toEqual([{ id: workstream.id, sessions: 0 }]);
    expect(engine.adapter.prompts[0]?.prompt).toContain(
      'Your claims: area api, hazard migrations.',
    );

    const without = engine.addTask('Beta', ['api']).workstream;
    engine.launch(without.id);
    await engine.runner.idle();
    expect(ws(without.id).state).toBe('DONE');
    expect(asked).toEqual([{ id: workstream.id, sessions: 0 }]);
    expect(engine.adapter.prompts).toHaveLength(2);
  });

  it("gives the hazard back when the branch can't take its base, and the session starts without it", async () => {
    const { asked, migrationsBase } = recordingMigrationsBase({
      kind: 'held',
      reason: 'uncommitted',
      instruction: 'Uncommitted changes in README.md are in the way of origin/main',
    });
    const workstream = await run(migrationsBase, ['api', 'migrations']);
    expect(asked).toEqual([{ id: workstream.id, sessions: 0 }]);
    expect(engine.adapter.prompts[0]?.prompt).toContain('Your claims: area api.');
  });
});

describe("a lane whose batch's base conflicts with its branch and who needs the migrations hazard", () => {
  const conflicted: BaseUpdate = {
    kind: 'conflicted',
    base: 'abc',
    paths: ['README.md'],
    note: 'markers are left in README.md',
  };
  const held: MigrationsBaseTake = {
    kind: 'held',
    reason: 'conflict',
    instruction: 'origin/main conflicts with this branch in README.md',
  };

  /**
   * A batch task that needs the hazard. The branch conflicts with its base until `markers` have been
   * resolved, which is when the lane's merge session has run; `beforeGate` leaves them, as it does for a
   * session that can resolve them, and the hazard's own base merge only holds the claim back.
   */
  async function conflicting(
    areas: string[],
    script: FakeScriptBook['Alpha'],
    answer: BaseUpdate = conflicted,
  ) {
    let resolved = false;
    const asks: string[] = [];
    const takes: string[] = [];
    const migrationsBase: MigrationsBase = {
      take: () => {
        takes.push(resolved ? 'ready' : 'held');
        return Promise.resolve(resolved ? { kind: 'ready' } : held);
      },
    };
    const baseUpdates: BaseUpdates = {
      beforeGate: (_batchId, _signal, given) => {
        asks.push(JSON.stringify(given ?? {}));
        if (resolved) return Promise.resolve({ kind: 'up_to_date', note: null });
        // The merge session that follows resolves the markers.
        resolved = given?.inSession === true;
        return Promise.resolve(answer);
      },
      gate: (_batchId, _signal, go) => go(),
      holdsBase: () => Promise.resolve(true),
      atLaunch: () => Promise.resolve({ kind: 'up_to_date', note: null }),
    };
    engine = await createTestEngine({ Alpha: script }, {}, { migrationsBase, baseUpdates });
    const batch = engine.state.write((ctx) =>
      insertBatch(ctx, { projectId: engine.project.id, title: 'Greetings', baseBranch: 'main' }),
    );
    const { workstream } = engine.addTask('Alpha', areas, [], undefined, batch.id);
    engine.launch(workstream.id);
    await engine.runner.idle();
    return { workstream, asks, takes };
  }

  it('is sent to its merge step before any session starts when it holds the hazard from its start, and its merge session is not sent again', async () => {
    const { workstream, asks } = await conflicting(['api', 'migrations'], [[turn]]);
    expect(engine.adapter.prompts).toHaveLength(0);
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      nextAction: { kind: 'merge', base: 'origin/main', paths: ['README.md'] },
    });
    expect(asks).toEqual(['{"inSession":true}']);
    expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.adapter.prompts).toHaveLength(1);
    expect(engine.adapter.prompts[0]?.prompt).toContain('10db merged origin/main into your branch');
    expect(ws(workstream.id).state).toBe('DONE');
  });

  it('is sent to its merge step when a claim for the hazard is refused mid-session, once its session ends, and can take the claim after the merge', async () => {
    const claim = {
      do: 'mcp' as const,
      tool: 'request_claim',
      args: { opId: 'op-claim-mig', kind: 'hazard', name: 'migrations', reason: 'a migration' },
    };
    const { workstream, asks, takes } = await conflicting(
      ['api'],
      [
        // The refusal asks the session to hand off: a handoff would otherwise start another session.
        [
          claim,
          { do: 'mcp', tool: 'write_handoff', args: handoffArgs('op-claim-handoff', 'Migration') },
          turn,
        ],
        [claim, turn],
      ],
    );
    expect(engine.adapter.prompts).toHaveLength(1);
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      nextAction: { kind: 'merge', base: 'origin/main', paths: ['README.md'] },
    });
    // No gate ran: the base was asked for once, as a session that can resolve markers.
    expect(asks).toEqual(['{"inSession":true}']);
    expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
    expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.adapter.prompts[1]?.prompt).toContain('- README.md');
    expect(ws(workstream.id).state).toBe('DONE');
    // The claim was refused once, then the merge session's own request_claim found the base in.
    expect(takes).toEqual(['held', 'ready']);
  });

  it("stops a run once, with a card naming the files, when the base can't be laid out as markers, instead of repeating its rounds", async () => {
    const claim = {
      do: 'mcp' as const,
      tool: 'request_claim',
      args: { opId: 'op-claim-mig', kind: 'hazard', name: 'migrations', reason: 'a migration' },
    };
    const notMerged: BaseUpdate = {
      kind: 'not_merged',
      note: 'origin/main conflicts with this branch, so this gate ran without its newer commits',
      held: {
        reason: 'conflict',
        paths: ['README.md', 'gone.txt', 'logo.png'],
        unmarkable: [
          { path: 'gone.txt', reason: 'one side deleted this file and the other changed it' },
          { path: 'logo.png', reason: 'it is a binary file' },
        ],
      },
    };
    const { workstream, asks } = await conflicting(
      ['api'],
      [
        [
          claim,
          { do: 'mcp', tool: 'write_handoff', args: handoffArgs('op-claim-handoff', 'Migration') },
          turn,
        ],
        [turn],
      ],
      notMerged,
    );
    // One session, no merge step, no second round.
    expect(engine.adapter.prompts).toHaveLength(1);
    expect(asks).toEqual(['{"inSession":true}']);
    expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'base_not_merged' });
    // Each file markers can't show, with which kind it is; the one they can is not blamed.
    const named =
      'gone.txt (one side deleted this file and the other changed it); logo.png (it is a binary file)';
    expect(ws(workstream.id).failureReason).toContain(named);
    expect(ws(workstream.id).failureReason).not.toContain('README.md');
    expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
    const cards = listInbox(engine.store.db, { states: ['OPEN'] });
    expect(cards).toHaveLength(1);
    expect(cards[0]?.body).toContain(named);
  });

  it('stops a run that holds the hazard from its start before any session starts, when the base cannot be laid out as markers', async () => {
    const { workstream } = await conflicting(['api', 'migrations'], [[turn], [turn]], {
      kind: 'not_merged',
      note: 'origin/main conflicts with this branch',
      held: { reason: 'conflict', paths: ['methods/hooks.py'] },
    });
    expect(engine.adapter.prompts).toHaveLength(0);
    expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'base_not_merged' });
    expect(listInbox(engine.store.db, { states: ['OPEN'] })).toHaveLength(1);
  });
});

describe("the batch's base when a lane launches", () => {
  it("is brought into the batch's copy before a lane's first session starts, never again for a lane that ran one or for work outside a batch, and the lane starts on the copy as it is when the base could not be brought in or threw", async () => {
    // What the base update answers at the next launch; each launch and the sessions started by then.
    let answer: BaseUpdate | Error = { kind: 'up_to_date', note: null };
    const launches: { batch: string; sessions: number }[] = [];
    const baseUpdates: BaseUpdates = {
      beforeGate: () => Promise.resolve({ kind: 'up_to_date', note: null }),
      gate: (_batchId, _signal, run) => run(),
      holdsBase: () => Promise.resolve(true),
      atLaunch: (batchId) => {
        launches.push({ batch: batchId, sessions: engine.adapter.prompts.length });
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
    };
    const titles = ['First', 'Started', 'Outside', 'NotMerged', 'Threw'] as const;
    engine = await createTestEngine(
      Object.fromEntries(titles.map((title) => [title, [[turn]]])),
      {},
      { baseUpdates },
    );
    // A project runs one batch at a time: each batch task is a lane of its own in this one.
    const batch = engine.state.write((ctx) =>
      insertBatch(ctx, { projectId: engine.project.id, title: 'Greetings', baseBranch: 'main' }),
    );
    /** Runs one task's lane until it stops, in the batch unless `inBatch` is false. */
    const run = async (title: (typeof titles)[number], inBatch: boolean, areas = ['api']) => {
      const { workstream } = engine.addTask(
        title,
        areas,
        [],
        undefined,
        inBatch ? batch.id : undefined,
      );
      // A lane that ran a session before has recorded where it started.
      if (title === 'Started')
        engine.state.write((ctx) => {
          patchWorkstream(ctx, workstream.id, null, { baseHead: 'abc' });
        });
      engine.launch(workstream.id);
      await engine.runner.idle();
      return workstream;
    };

    await run('First', true);
    expect(launches).toEqual([{ batch: batch.id, sessions: 0 }]);
    expect(engine.adapter.prompts).toHaveLength(1);

    // A lane that already ran a session, whose changes are in the copy, and work outside a batch.
    // The started lane's made-up base head leaves it queued with its claims, so it takes ui.
    await run('Started', true, ['ui']);
    const outside = await run('Outside', false);
    expect(ws(outside.id).state).toBe('DONE');
    expect(launches).toHaveLength(1);
    expect(engine.adapter.prompts).toHaveLength(3);

    for (const [title, failed] of [
      ['NotMerged', { kind: 'not_merged', note: 'fetch failed' }],
      ['Threw', new Error('git is gone')],
    ] as const) {
      answer = failed;
      const before = launches.length;
      const lane = await run(title, true);
      expect(ws(lane.id).state, title).toBe('DONE');
      // Asked once, before the lane's own session: every session before it was an earlier lane's.
      expect
        .soft(launches.slice(before), title)
        .toEqual([{ batch: batch.id, sessions: engine.adapter.prompts.length - 1 }]);
    }
    expect(launches).toHaveLength(3);
    expect(engine.adapter.prompts).toHaveLength(5);
  });
});

describe("a batch's gate while new work is held", () => {
  /** Base updates that bring nothing in, recording in `order` each turn taken and each update. */
  function recordingBase(order: string[]): BaseUpdates {
    return {
      beforeGate: () => {
        order.push('base');
        return Promise.resolve({ kind: 'up_to_date', note: null });
      },
      gate: (_batchId, _signal, run) => {
        order.push('turn');
        return run();
      },
      holdsBase: () => Promise.resolve(true),
      atLaunch: () => Promise.resolve({ kind: 'up_to_date', note: null }),
    };
  }

  /** The real gate, recording in `order` each gate asked for and each command that starts. */
  function recordingGate(order: string[]): GateRunner {
    const gate = createGateRunner({ sandbox: null, logger: silentLogger });
    return {
      run: (request) => {
        order.push('gate asked');
        return gate.run({
          ...request,
          onSpawn: (pid) => {
            order.push('gate spawned');
            request.onSpawn?.(pid);
          },
        });
      },
    };
  }

  /** Starts one task in a batch under `hold`; its session ends when `endSession` is called. */
  async function laneInBatch(hold: Hold, baseUpdates: BaseUpdates, order: string[]) {
    engine = await createTestEngine(
      { Alpha: [[{ do: 'await_message', contains: 'go' }, turn]] },
      {},
      { baseUpdates, hold, gate: recordingGate(order) },
    );
    const start = vi.spyOn(engine.adapter, 'open');
    const batch = engine.state.write((ctx) =>
      insertBatch(ctx, { projectId: engine.project.id, title: 'Greetings', baseBranch: 'main' }),
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], undefined, batch.id);
    engine.launch(workstream.id);
    await waitFor(() => start.mock.results.length === 1);
    const session = start.mock.results[0]?.value as { send(text: string): void } | undefined;
    if (!session) throw new Error('no session started');
    return {
      workstream,
      endSession: () => {
        session.send('go');
      },
    };
  }

  it("parks before it takes the batch's turn, so nothing of the batch waits behind it", async () => {
    const order: string[] = [];
    const fake = fakeHold(false);
    const { workstream, endSession } = await laneInBatch(fake.hold, recordingBase(order), order);
    fake.begin();
    endSession();
    await waitFor(() => fake.parked() === 1);
    expect(order).toEqual([]);
    fake.release();
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(order).toEqual(['turn', 'gate asked', 'base', 'gate spawned']);
  });

  it('starts no gate when the hold came on while its base came in', async () => {
    const order: string[] = [];
    const fake = fakeHold(false);
    const recording = recordingBase(order);
    let cameIn = false;
    const { workstream, endSession } = await laneInBatch(
      fake.hold,
      {
        ...recording,
        beforeGate: (batchId, signal, options) => {
          if (!cameIn) fake.begin();
          cameIn = true;
          return recording.beforeGate(batchId, signal, options);
        },
      },
      order,
    );
    endSession();
    await waitFor(() => fake.parked() === 1);
    expect(order).not.toContain('gate spawned');
    fake.release();
    await engine.runner.idle();
    expect(order).toContain('gate spawned');
    expect(ws(workstream.id).state).toBe('DONE');
  });
});
