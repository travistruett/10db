import { WorkstreamState, type NextAction, type WorkstreamId } from '@10db/contracts';
import {
  acquireClaims,
  addPrerequisite,
  claimRequestsForTask,
  createTestStore,
  getProject,
  getWorkstreamRow,
  insertSession,
  insertTask,
  insertWorkstream,
  patchWorkstream,
  seedProject,
  transitionWorkstream,
  type WorkstreamRow,
} from '@10db/db';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTempRepo, isolatedGitEnv, waitFor, type TempDir } from '../../test/fixtures';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { createGit } from '../git';
import { parkOnClaim } from '../mcp';
import { GATE_FILES_POLL_MS, waitForForeignFiles } from './gate-foreign-hold';
import { foreignOwner } from './gate-foreign-owner';

let handle: ReturnType<typeof createTestStore> | undefined;
let repo: TempDir | undefined;
afterEach(() => {
  handle?.close();
  handle = undefined;
  repo?.cleanup();
  repo = undefined;
});

const running = [WorkstreamState.Starting, WorkstreamState.Running];
const verifying = [...running, WorkstreamState.Verifying];

/** A project whose areas are `src/<area>/**`, and a way to add its runs, each in a state. */
function seedRuns() {
  handle = createTestStore();
  const { store } = handle;
  const names = ['api', 'ui', 'web', 'docs', 'ops', 'cli', 'jobs', 'e2e'];
  const restarted = ['auth', 'mail', 'push', 'sync', 'feed', 'tags'];
  const projectId = seedProject(store, {
    areas: [...names, ...restarted].map((name) => ({ name, globs: [`src/${name}/**`] })),
  }).id;
  const state = createStateStore(store, createEventBus());
  const run = (
    title: string,
    areas: string[],
    path: readonly WorkstreamState[],
    options: {
      readonly claimed?: string[];
      readonly next?: NextAction;
      readonly ran?: boolean;
    } = {},
  ) =>
    state.write((ctx) => {
      const task = insertTask(ctx, projectId, {
        title,
        acceptanceCriteria: ['it works'],
        areas,
      });
      const ws = insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      const claims = acquireClaims(ctx, {
        projectId,
        workstreamId: ws.id,
        requests: claimRequestsForTask(
          { areas: options.claimed ?? areas },
          getProject(ctx.tx, projectId),
        ),
        leaseExpiresAt: '2999-01-01T00:00:00.000Z',
      });
      if (!claims.ok) throw new Error(`claim conflict on ${claims.conflict.name}`);
      if (options.ran)
        insertSession(ctx, {
          workstreamId: ws.id,
          provider: 'claude',
          model: 'sonnet',
          effort: 'medium',
          mode: 'managed',
          mcpTokenHash: title,
        });
      for (const to of path)
        transitionWorkstream(ctx, ws.id, {
          to,
          fence: null,
          ...(to === WorkstreamState.Queued && options.next
            ? { patch: { nextAction: options.next } }
            : {}),
        });
      return getWorkstreamRow(ctx.tx, ws.id);
    });
  return { store, run };
}

describe('foreignOwner', () => {
  it('names only a run that can still settle a held file, so two held gates never wait on each other', () => {
    const { store, run } = seedRuns();
    const sentBack = [...verifying, WorkstreamState.Queued];
    const uncommitted: NextAction = { kind: 'uncommitted', paths: ['src/ops/a.py'] };
    const alpha = run('Alpha', ['ui'], verifying);
    const gamma = run('Gamma', ['api'], verifying);
    const beta = run('Beta', ['web'], running);
    run('Delta', ['docs'], []);
    run('Sent', ['ops'], sentBack, { next: uncommitted });
    // Its next start needs Alpha's area as well as its own.
    run('Blocked', ['cli', 'ui'], sentBack, { claimed: ['cli'], next: uncommitted });
    // Restarted while it verified, so it is queued to run its gate again.
    run('Again', ['jobs'], sentBack, { next: { kind: 'verify' } });
    run('Stuck', ['e2e', 'ui'], sentBack, { claimed: ['e2e'], next: { kind: 'verify' } });
    // Restarted while they wrote, so each is queued to go on with its session.
    const resume: NextAction = { kind: 'resume', providerSessionId: 'p', reason: 'recovery' };
    const wrote = [...running, WorkstreamState.Queued];
    const ran = { ran: true, next: resume };
    run('Resumed', ['auth'], wrote, ran);
    run('Restarted', ['mail'], wrote, { ran: true });
    run('Wanting', ['push', 'ui'], wrote, { ...ran, claimed: ['push'] });
    // Restarted before the run was parked on what it asked to wait for.
    const waiting = run('Waiting', ['sync'], wrote, ran);
    const parked = run('Parked', ['feed'], wrote, ran);
    const laned = run('Laned', ['tags'], wrote, ran);
    store.write((ctx) => {
      addPrerequisite(ctx, waiting.taskId, alpha.taskId);
      parkOnClaim(ctx, { workstreamId: parked.id, kind: 'area', name: 'ui' });
      // A lane run's park takes its files out of the folder, so it is still waited on.
      patchWorkstream(ctx, laned.id, null, { branch: 'main', laneBranch: '10db/lane/laned' });
      addPrerequisite(ctx, laned.taskId, alpha.taskId);
    });

    type Held = Readonly<Record<string, readonly string[]>>;
    const rows: [string, WorkstreamRow, string, Held, string | null][] = [
      ['dirt nobody claims, held by Alpha', alpha, 'README.md', {}, null],
      ['dirt in a verifying run’s claim', gamma, 'src/ui/x.py', {}, 'Alpha'],
      ['dirt in a queued run’s claim', alpha, 'src/docs/z.md', {}, null],
      ['dirt in a sent-back run’s claim', alpha, 'src/ops/a.py', {}, 'Sent'],
      ['a sent-back run that needs the held run’s claim', alpha, 'src/cli/a.py', {}, null],
      ['the same run, held by another', gamma, 'src/cli/a.py', {}, 'Blocked'],
      ['dirt in the claim of a run queued to check again', alpha, 'src/jobs/a.py', {}, 'Again'],
      ['such a run that needs the held run’s claim', alpha, 'src/e2e/a.py', {}, null],
      ['dirt in the claim of a run restarted to resume', alpha, 'src/auth/a.py', {}, 'Resumed'],
      ['dirt in the claim of a run restarted to start', alpha, 'src/mail/a.py', {}, 'Restarted'],
      ['a restarted run that needs the held run’s claim', alpha, 'src/push/a.py', {}, null],
      ['a restarted run that waits for the held task', alpha, 'src/sync/a.py', {}, null],
      ['a restarted run that asked for the held run’s claim', alpha, 'src/feed/a.py', {}, null],
      ['a restarted lane run that waits for the held task', alpha, 'src/tags/a.py', {}, 'Laned'],
      ['dirt in a running run’s claim', alpha, 'src/web/y.py', {}, 'Beta'],
      ['the held run’s own claim', beta, 'src/web/y.py', {}, null],
      ['a held run that waits on a fix task', gamma, 'src/ui/x.py', { [alpha.id]: [] }, null],
      [
        'a held run that waits on the asking run',
        gamma,
        'src/ui/x.py',
        { [alpha.id]: ['src/api/a.py'] },
        null,
      ],
      [
        'a held run that waits on a third run that writes',
        gamma,
        'src/ui/x.py',
        { [alpha.id]: ['src/web/y.py'] },
        'Alpha',
      ],
      [
        'a held run with one file only the asking run can settle',
        gamma,
        'src/ui/x.py',
        { [alpha.id]: ['src/web/y.py', 'src/api/a.py'] },
        null,
      ],
      [
        'a held run that also read a file nobody claims',
        gamma,
        'src/ui/x.py',
        { [alpha.id]: ['src/web/y.py', 'README.md'] },
        'Alpha',
      ],
    ];
    for (const [name, held, path, holds, owner] of rows) {
      const holdOf = (id: WorkstreamId) => holds[id] ?? null;
      expect.soft(foreignOwner(store.db, held, [path], holdOf)?.title ?? null, name).toBe(owner);
    }
  });

  it('waits only on the files still unsettled, and stops when no run can settle one of those', async () => {
    const { store, run } = seedRuns();
    run('Alpha', ['ui'], running);
    const beta = run('Beta', ['web'], verifying);
    const gamma = run('Gamma', ['api'], verifying);
    // Beta's own gate is held on Gamma's file, so Beta cannot settle y.py while Gamma waits.
    const holdOf = (id: WorkstreamId) => (id === beta.id ? ['src/api/a.py'] : null);
    const checkout = (repo = createTempRepo()).path;
    const [x, y] = ['src/ui/x.py', 'src/web/y.py'] as const;
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(checkout, path)), { recursive: true });
      writeFileSync(join(checkout, path), text);
    };
    const commit = (path: string) => {
      for (const args of [
        ['add', path],
        ['commit', '-q', '-m', path, '--', path],
      ])
        execFileSync('git', ['-C', checkout, ...args], { env: isolatedGitEnv(), stdio: 'pipe' });
    };
    const clock = new ManualClock();
    const abort = new AbortController();
    const hold = () => {
      const seen: { readonly waits: string[][]; outcome?: string } = { waits: [] };
      const done = waitForForeignFiles(
        { db: store.db, git: createGit(), clock, holdOf },
        {
          row: gamma,
          checkout,
          paths: [x, y],
          signal: abort.signal,
          waitsOn: (paths) => seen.waits.push([...paths]),
        },
      ).then((outcome) => (seen.outcome = outcome));
      return { seen, done };
    };
    // Advances only while unmet, so no read of the folder is under way when the next commit is made.
    const polledUntil = (met: () => boolean) =>
      waitFor(() => {
        if (met()) return true;
        clock.advance(GATE_FILES_POLL_MS);
        return undefined;
      });

    write(x, 'dirty');
    write(y, 'dirty');
    const first = hold();
    await polledUntil(() => first.seen.waits.length > 0);
    // Alpha can still settle x.py, so the wait goes on although nothing can settle y.py.
    expect(first.seen).toEqual({ waits: [[x, y]] });
    commit(x);
    // Alpha still claims x.py, but it is settled: only y.py is left, and no run can settle it.
    await polledUntil(() => first.seen.outcome !== undefined);
    expect(first.seen.outcome).toBe('settled');

    write(x, 'dirty again');
    const second = hold();
    await polledUntil(() => second.seen.waits.length > 0);
    commit(y);
    await polledUntil(() => second.seen.waits.at(-1)?.length === 1);
    expect(second.seen.waits.at(-1)).toEqual([x]);
    abort.abort();
    await second.done;
  });
});
