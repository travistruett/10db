import {
  ConflictError,
  copyStartCommand,
  OnboardingCommitKind,
  OnboardingState,
  OnboardingStep,
  OnboardingWhy,
  parseProjectFile,
  type ProjectFileActions,
} from '@10db/contracts';
import { getProject } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { createFolderHold } from '../folder-hold';
import { GhError, PrState } from '../github';
import { silentLogger } from '../log';
import { lastCommandRuns } from '../pictures';
import { refreshProjectFile } from '../project-file';
import { makeDraftCommit } from './branch';
import { commitOnboarding, FOREIGN_BRANCH_SENTENCE, type CommitDeps } from './commit';
import { baseHasFile, createOnboarding, createProver, createRunHosts } from './index';
import { initialRows, readRecord, runDto, writeRecord, type OnboardingRecord } from './run-record';

let h: DeliveryHarness;
const DRAFT: ProjectFileActions = { app: { name: 'Start the app', command: 'make up' } };
const abort = new AbortController();

function deps(): CommitDeps {
  return {
    state: h.state,
    git: h.git,
    gh: h.gh,
    folderHold: createFolderHold({ state: h.state, bus: h.bus }),
    clock: h.ctx.clock,
    dataDir: h.dataDir,
    networkEnv: () => h.ctx.networkEnv(),
    limits: h.ctx.limits,
  };
}

/** A run that has proved a draft on `baseSha`, with the commit the draft makes on it kept as its tip. */
async function provedRun(baseSha: string, patch: Partial<OnboardingRecord> = {}) {
  const made = await makeDraftCommit(h.git, h.repo, baseSha, DRAFT);
  const record: OnboardingRecord = {
    projectId: h.project.id,
    state: OnboardingState.Proved,
    why: OnboardingWhy.AddProject,
    attempt: 1,
    background: false,
    runHosts: [],
    dockerTurnedOn: false,
    repairAllowed: false,
    startedAt: '2026-12-08T10:00:00.000Z',
    endedAt: '2026-12-08T10:05:00.000Z',
    baseSha,
    sha: baseSha,
    facts: [],
    rows: initialRows('2026-12-08T10:00:00.000Z'),
    draft: DRAFT,
    branchChanges: ['10db.json'],
    variant: null,
    proof: null,
    failure: null,
    repair: null,
    commit: null,
    wait: null,
    reads: [],
    fixedComposeName: null,
    teardownRisk: null,
    profile: null,
    noApp: false,
    tip: made.tip,
    tookOverAt: null,
    unsafe: false,
    notNow: false,
    openedTask: null,
    pending: null,
    closedSha: null,
    landed: null,
    ...patch,
  };
  h.state.write((ctx) => {
    writeRecord(ctx, record);
  });
  return { record, tip: made.tip };
}

/** The onboarding service as a daemon builds it at a start; nothing here reaches a proof. */
function restarted() {
  const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
    camera: new FakeCamera(),
  });
  const { gh, folderHold, networkEnv, limits } = deps();
  return createOnboarding({
    state: h.state,
    git: h.git,
    clock: h.ctx.clock,
    logger: silentLogger,
    dataDir: h.dataDir,
    delivery: { gh, folderHold, networkEnv, limits },
    runtime,
    prover: createProver({
      runHosts: createRunHosts(),
      baseHas: (project) => baseHasFile(h.git, project),
      runtime,
      leftovers: () => Promise.resolve([]),
      clock: h.ctx.clock,
    }),
  });
}

const project = () => getProject(h.state.db, h.project.id);
const runOf = () => {
  const record = readRecord(h.state.db, h.project.id);
  if (record === null) throw new Error('no run');
  return runDto(record, new Date());
};

describe('Commit 10db.json through real git', () => {
  it('lands in the folder on its base, finds its own commit on a rerun, and refuses a same-path base change', async () => {
    h = createDeliveryHarness({ delivery: 'local' }, { trigger: false });
    // The base's own file has a key 10db does not know, which makes the whole file unusable.
    const kept = {
      $schema: 'https://example.com/10db.json',
      copy: {
        compose: { files: ['compose.yaml'], web: { service: 'web', port: 80 } },
        teardown: { name: 'Remove', command: 'make down' },
      },
    };
    h.commit('10db.json', JSON.stringify({ ...kept, stray: true, actions: {} }));
    const base = h.git$('rev-parse', 'HEAD');
    await provedRun(base);

    const landed = await commitOnboarding(deps(), project(), abort.signal);
    expect(landed).toMatchObject({ kind: 'folder', url: null, merged: false });
    const written = h.git$('show', 'main:10db.json');
    expect(JSON.parse(written) as unknown).toEqual({ ...kept, actions: DRAFT });
    expect(parseProjectFile(written).problem).toBeNull();
    const after = h.git$('rev-parse', 'main');
    expect(after).toBe(landed.sha);

    // A restart after the landing runs it again: the operation id finds its commit, and nothing lands twice.
    const again = await commitOnboarding(deps(), project(), abort.signal);
    expect(again.sha).toBe(after);
    expect(h.git$('rev-parse', 'main')).toBe(after);

    // The base changed 10db.json after another proof: landing the draft would undo that change.
    h.commit(
      '10db.json',
      JSON.stringify({ actions: { app: { name: 'Other', command: 'make other' } } }),
    );
    const moved = h.git$('rev-parse', 'main');
    await provedRun(base, { attempt: 2 });
    const refused: unknown = await commitOnboarding(deps(), project(), abort.signal).catch(
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(ConflictError);
    expect((refused as Error).message).toContain('10db.json');
    expect(h.git$('rev-parse', 'main')).toBe(moved);
    // A refusal is not an interruption: nothing is left pending for a restart to finish without a click.
    expect(readRecord(h.state.db, h.project.id)?.pending).toBeNull();
  });

  it('pushes the pull request branch with a lease, refuses a foreign tip, and finds a push a restart cut off', async () => {
    h = createDeliveryHarness({ delivery: 'pull_request' }, { trigger: false });
    h.git$('fetch', 'origin');
    const base = h.git$('rev-parse', 'refs/remotes/origin/main');
    await provedRun(base);

    const branch = '10db/add-10db-json';
    // Someone else's commit is on the branch: nothing is replaced, and the sentence says so.
    const theirs = h.teammatePush(branch, 'notes.txt', 'theirs');
    // The lease alone, whatever the checks before it saw: a branch that exists is not replaced by a push that
    // expects none.
    const { tip: proposed } = await provedRun(base);
    await expect(
      h.git.pushCommitTo(
        h.repo,
        proposed,
        branch,
        { env: h.ctx.networkEnv(), timeoutMs: h.ctx.limits.pushTimeoutMs, signal: abort.signal },
        null,
      ),
    ).rejects.toMatchObject({ kind: 'rejected' });
    expect(h.origin$('rev-parse', `refs/heads/${branch}`)).toBe(theirs);
    const refused: unknown = await commitOnboarding(deps(), project(), abort.signal).catch(
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(ConflictError);
    expect((refused as Error).message).toBe(FOREIGN_BRANCH_SENTENCE);
    expect(h.origin$('rev-parse', `refs/heads/${branch}`)).toBe(theirs);
    expect(h.gh.prCreates()).toHaveLength(0);

    // A tip that looks like 10db's is adopted only when it is 10db's: on origin's base, by 10db. One on someone's
    // commit, or by someone else, is left alone; one of 10db's own is leased and its pull request edited.
    const own = { name: '10db', email: '10db@users.noreply.github.com' };
    const looksLike = (parent: string, author: { name: string; email: string }) =>
      h.git.fileCommit(h.repo, {
        parent,
        path: '10db.json',
        text: '{"actions":{}}\n',
        author,
        message: 'chore: add 10db.json',
      });
    const pull = h.gh.openPr(branch);
    await h.git.fetchCommit(h.repo, theirs, {
      env: h.ctx.networkEnv(),
      timeoutMs: h.ctx.limits.networkTimeoutMs,
      signal: abort.signal,
    });
    for (const impostor of [
      await looksLike(theirs, own),
      await looksLike(base, { name: 'Someone', email: 'someone@example.com' }),
    ]) {
      h.git$('push', '-f', 'origin', `${impostor}:refs/heads/${branch}`);
      const turned: unknown = await commitOnboarding(deps(), project(), abort.signal).catch(
        (error: unknown) => error,
      );
      expect((turned as Error).message).toBe(FOREIGN_BRANCH_SENTENCE);
      expect(h.origin$('rev-parse', `refs/heads/${branch}`)).toBe(impostor);
    }
    const old = await looksLike(base, own);
    h.git$('push', '-f', 'origin', `${old}:refs/heads/${branch}`);
    const adopted = await commitOnboarding(deps(), project(), abort.signal);
    expect(adopted.url).toBe(pull);
    expect(h.origin$('rev-parse', `refs/heads/${branch}`)).toBe(adopted.sha);
    expect(h.gh.prCreates()).toHaveLength(0);
    // The pull request is closed unmerged: the next Commit leases the branch as it is and opens another.
    h.gh.setState(pull, PrState.Closed);

    // A restart between a push and its pull request: the record says what was pending, the branch holds it, and no
    // pull request exists. The next Commit takes the branch as its own and opens the pull request.
    h.origin$('update-ref', '-d', `refs/heads/${branch}`);
    const { tip } = await provedRun(base);
    h.git$('push', 'origin', `${tip}:refs/heads/${branch}`);
    await provedRun(base, { pending: { sha: tip, branch, expect: null } });
    const resumed = await commitOnboarding(deps(), project(), abort.signal);
    expect(resumed.kind).toBe('pull_request');
    expect(h.origin$('rev-parse', `refs/heads/${branch}`)).toBe(resumed.sha);
    expect(h.gh.prCreates()).toHaveLength(1);

    // The push reaches origin and the pull request's create fails: the next click leases that push as 10db's own.
    if (resumed.url === null) throw new Error('the resumed Commit opened no pull request');
    h.gh.setState(resumed.url, PrState.Closed);
    h.origin$('update-ref', '-d', `refs/heads/${branch}`);
    await provedRun(base);
    h.gh.failNext.set('prCreate', new GhError('failed', 'gh pr create failed (exit 1): network'));
    await expect(commitOnboarding(deps(), project(), abort.signal)).rejects.toBeInstanceOf(GhError);
    const stranded = h.origin$('rev-parse', `refs/heads/${branch}`);
    expect(readRecord(h.state.db, h.project.id)?.closedSha).toBe(stranded);
    const retried = await commitOnboarding(deps(), project(), abort.signal);
    expect(h.origin$('rev-parse', `refs/heads/${branch}`)).toBe(retried.sha);
    expect(h.gh.prCreates()).toHaveLength(2);

    // A restart cuts off a Commit that was pushing to the open pull request again: the next daemon finishes it.
    const moved = h.teammatePush('main', 'notes.txt', 'moved');
    h.git$('fetch', 'origin');
    const { tip: next } = await provedRun(moved);
    await provedRun(moved, {
      state: OnboardingState.Committed,
      commit: retried,
      pending: { sha: next, branch, expect: retried.sha },
    });
    const onboarding = restarted();
    await onboarding.recover();
    await expect
      .poll(() => readRecord(h.state.db, h.project.id)?.pending, { timeout: 20_000 })
      .toBeNull();
    const pushed = h.origin$('rev-parse', `refs/heads/${branch}`);
    expect(h.origin$('rev-parse', `${pushed}^`)).toBe(moved);
    expect(runOf().commit).toMatchObject({ url: retried.url, sha: pushed, merged: false });
    expect(h.gh.prCreates()).toHaveLength(2);

    // The push reached origin before the restart and the pull request was closed since: no other is opened
    // without a click, and that click still knows the branch as 10db's.
    if (retried.url === null) throw new Error('there is no pull request to close');
    h.gh.setState(retried.url, PrState.Closed);
    await provedRun(moved, {
      state: OnboardingState.Committed,
      commit: retried,
      pending: { sha: pushed, branch, expect: retried.sha },
    });
    await restarted().recover();
    expect(readRecord(h.state.db, h.project.id)).toMatchObject({
      state: OnboardingState.Proved,
      commit: null,
      pending: null,
      closedSha: pushed,
    });
    await onboarding.stop();
  });

  it('lets copies run a proved app that needs no clean-up, until a later proof finds one unsafe', async () => {
    h = createDeliveryHarness({ delivery: 'pull_request' }, { trigger: false });
    h.teammatePush('main', '10db.json', JSON.stringify({ actions: DRAFT }));
    h.git$('fetch', 'origin');
    const base = h.git$('rev-parse', 'refs/remotes/origin/main');
    const onboarding = restarted();
    const read = async () => {
      await refreshProjectFile(
        {
          state: h.state,
          git: h.git,
          logger: silentLogger,
          proof: (id, file) => onboarding.fileProof(id, file),
        },
        h.project.id,
      );
      return copyStartCommand(project());
    };
    expect(await read()).toBeNull();

    const at = '2026-12-08T10:05:00.000Z';
    const proof = {
      at,
      sha: base,
      copyName: 'amber-fox',
      route: '/',
      elapsedMs: 9_000,
      worked: {
        app: '`make up`',
        signIn: 'no sign-in needed',
        copies: 'each copy has its own folder and port',
        pages: '/ loaded',
        cleanUp: 'nothing left after teardown',
      },
    };
    const commit = {
      kind: OnboardingCommitKind.PullRequest,
      url: 'https://github.com/acme/widgets/pull/1',
      sha: base,
      at,
      merged: true,
    };
    const { record } = await provedRun(base, { state: OnboardingState.Committed, commit, proof });
    expect(await read()).toBe('make up');
    expect(lastCommandRuns(h.state.db, project()).start).toMatchObject({ ok: true, at });

    // The base moved, so it is proved again: the last proof stands while that runs, and while the app is only broken.
    const again = (patch: Partial<OnboardingRecord>) => {
      h.state.write((ctx) => {
        writeRecord(ctx, { ...record, ...patch });
      });
      return read();
    };
    expect(await again({ state: OnboardingState.Proving, proof: null, draft: {} })).toBe('make up');
    const failure = { sentence: 'It failed', tail: '', repairBlocked: null, blockedHosts: [] };
    const failed = (unsafe: boolean) =>
      again({
        state: OnboardingState.Failed,
        proof: null,
        unsafe,
        failure: { ...failure, step: OnboardingStep.Start, headline: null, decide: null },
      });
    expect(await failed(false)).toBe('make up');
    expect(await failed(true)).toBeNull();

    // A repair that changed another file proves the app only with that file, which the base has once it merges.
    const repaired = { branchChanges: ['10db.json', 'Makefile'] };
    expect(await again({ ...repaired, state: OnboardingState.Proved, commit: null })).toBeNull();
    expect(await again({ ...repaired, commit: { ...commit, merged: false } })).toBeNull();
    // The base's 10db.json was the draft all along, so a restart does not read it as the merge.
    const tip = h.teammatePush('10db/work-out-app', 'Makefile', 'up:\n\t@true\n');
    h.git$('fetch', 'origin');
    await again({ ...repaired, tip, commit: { ...commit, merged: false } });
    await onboarding.recover();
    expect(runOf().commit?.merged).toBe(false);
    // It merges: only the Makefile moves on the base, and the proof counts.
    h.teammatePush('main', 'Makefile', 'up:\n\t@true\n');
    h.git$('fetch', 'origin');
    onboarding.baseRead(h.project.id, { fileChanged: false, paths: ['Makefile'] });
    await expect.poll(() => runOf().commit?.merged, { timeout: 20_000 }).toBe(true);
    expect(await read()).toBe('make up');
    expect(await again({ ...repaired, commit })).toBe('make up');
    await onboarding.stop();
  });

  it('lays the commit over a base with no file until the base holds one, and reads a local base with no origin', async () => {
    h = createDeliveryHarness({ delivery: 'pull_request' }, { trigger: false });
    h.git$('fetch', 'origin');
    const base = h.git$('rev-parse', 'refs/remotes/origin/main');
    const { tip } = await provedRun(base);
    const proposal = {
      actions: DRAFT,
      sha: tip,
      url: 'https://github.com/acme/widgets/pull/1',
      onlyFile: true,
      usable: true,
    };
    const changes: { fileChanged: boolean; paths: readonly string[] }[] = [];
    const reading = {
      state: h.state,
      git: h.git,
      logger: silentLogger,
      proposal: () => proposal,
      baseRead: (_id: unknown, change: { fileChanged: boolean; paths: readonly string[] }) => {
        changes.push(change);
      },
      seenFile: new Map<never, string | null>(),
    };
    await refreshProjectFile(reading, h.project.id);
    expect(project().repoFile).toMatchObject({ from: 'proposed', problem: null });
    expect(project().repoFile?.actions).toEqual(DRAFT);

    // The pull request merges: the base's own file wins and the proposal goes.
    h.teammatePush('main', '10db.json', JSON.stringify({ actions: DRAFT }));
    h.git$('fetch', 'origin');
    await refreshProjectFile(reading, h.project.id);
    expect(project().repoFile).toMatchObject({ from: 'base', proposal: null });
    expect(changes.at(-1)?.fileChanged).toBe(true);

    // A project with no origin has no push to check a file by: one that landed on its local base from a lane is
    // not used, the project keeps its snapshot and the builder is told once. 10db's own landed Commit is used.
    h.git$('remote', 'remove', 'origin');
    h.commit(
      '10db.json',
      JSON.stringify({ actions: { app: { name: 'Local', command: 'make local' } } }),
    );
    const asked: string[] = [];
    let landed: string | null = null;
    const local = {
      state: h.state,
      git: h.git,
      logger: silentLogger,
      landed: () => landed,
      baseChanged: (_id: unknown, branch: string) => {
        asked.push(branch);
      },
      seen: new Map<never, string | null>(),
    };
    await refreshProjectFile(local, h.project.id);
    await refreshProjectFile(local, h.project.id);
    expect(project().repoFile?.actions.app?.command).toBe('make up');
    expect(asked).toEqual(['main']);
    landed = h.git$('rev-parse', 'HEAD');
    await refreshProjectFile(local, h.project.id);
    expect(project().repoFile?.actions.app?.command).toBe('make local');
  });
});
