import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { AccountId } from '@10db/contracts';
import {
  getWorkstream,
  insertBatch,
  listEventsAfter,
  listSkipsForWorkstream,
  patchProject,
  transitionBatch,
  transitionWorkstream,
} from '@10db/db';
import { afterEach } from 'vitest';
import { createLauncher } from '../src/environment';
import type { LaneSessionSpec } from '../src/sessions';
import type { TestEngine } from './engine';
import { createMemoryKeychain, handoffArgs, isolatedGitEnv, tempDir } from './fixtures';

/** A launcher whose project env is `base` less its billing switches. */
export const launcherOver = (base: Record<string, string>) => ({
  launcher: createLauncher({
    base: () => base,
    clientApp: 'test',
    keychain: createMemoryKeychain(),
  }),
});

export const write = (path: string, content = 'x') => ({
  do: 'tool' as const,
  toolName: 'Write',
  input: { file_path: path, content },
});
export const commit = (opId: string, paths: string[]) => ({
  do: 'mcp' as const,
  tool: 'commit',
  args: { opId, paths, message: `Commit ${opId}` },
});
export const turn = { do: 'turn_complete' as const };
/** No rule allows it in a lane on the fake's default mode: the broker skips it. */
export const curl = {
  do: 'tool' as const,
  toolName: 'Bash',
  input: { command: 'curl -s https://example.com' },
};
export const shell = (command: string) => ({
  do: 'tool' as const,
  toolName: 'Bash',
  input: { command },
});

export const approve = (opId: string) => ({
  do: 'mcp' as const,
  tool: 'complete_step',
  args: { opId, summary: 'Looks right.', verdict: 'approve' },
});
/** One step's work: a file written and committed, then the turn ends. */
export const implement = (opId: string, path = 'src/api/a.txt', content = opId) => [
  write(path, content),
  commit(opId, [path]),
  turn,
];
export const handOff = (opId: string, nextAction: string) => ({
  do: 'mcp' as const,
  tool: 'write_handoff',
  args: handoffArgs(opId, nextAction),
});

/** Every spec the engine's fake adapter is started with from now on, in order. */
export function recordSpecs(engine: TestEngine): LaneSessionSpec[] {
  const specs: LaneSessionSpec[] = [];
  engine.adapter.seen = (spec) => {
    specs.push(spec);
    return {};
  };
  return specs;
}

/** An open batch on a real worktree made by git, as the daemon's cut would leave it. */
export function worktreeBatch(
  engine: TestEngine,
  { title = 'Greetings', branch = 'batch/one' } = {},
) {
  const worktrees = tempDir('runner-worktrees');
  const path = join(worktrees.path, 'wt');
  execFileSync('git', ['-C', engine.repoPath, 'worktree', 'add', '-q', '-b', branch, path], {
    env: isolatedGitEnv(),
    stdio: 'pipe',
  });
  const batch = engine.state.write((ctx) => {
    const inserted = insertBatch(ctx, {
      projectId: engine.project.id,
      title,
      baseBranch: 'main',
      worktreePath: realpathSync(path),
    });
    return transitionBatch(ctx, inserted.id, { to: 'OPEN', patch: { branch, baseSha: 'x' } });
  });
  return {
    batch,
    path: realpathSync(path),
    cleanup: () => {
      worktrees.cleanup();
    },
  };
}

/** Each suite owns its current engine, even when Vitest shares the module graph between files. */
export function runnerScenario(engine: () => TestEngine) {
  afterEach(async () => {
    await engine().close();
  });
  const ws = (id: Parameters<typeof getWorkstream>[1]) => getWorkstream(engine().store.db, id);
  /** What a run skipped, oldest first, by the fields the builder is shown. */
  const skipsOf = (id: Parameters<typeof getWorkstream>[1]) =>
    listSkipsForWorkstream(engine().store.db, id).map(({ toolName, summary, kind, source }) => ({
      toolName,
      summary,
      kind,
      source,
    }));
  /** Whether the run ever waited on the builder. */
  const everWaited = (id: Parameters<typeof getWorkstream>[1]) =>
    transitions(id).some((t) => t.endsWith('->WAITING_HUMAN'));
  const transitions = (id: Parameters<typeof getWorkstream>[1]) =>
    listEventsAfter(engine().store.db, 0, 1000)
      .filter((e) => e.type === 'workstream.changed' && e.entityId === id)
      .map((e) =>
        [e.data['from'], e.data['to']].map((s) => (typeof s === 'string' ? s : '?')).join('->'),
      );

  const moveTo = (accountId: AccountId) =>
    engine().state.write((ctx) => patchProject(ctx, engine().project.id, { accountId }));
  /** What the scheduler does once the new account isn't paused. */
  const requeue = (id: Parameters<typeof getWorkstream>[1]) =>
    engine().state.write((ctx) => transitionWorkstream(ctx, id, { to: 'QUEUED', fence: null }));

  /** Launches the run until `done` accepts its state, at most `max` times. */
  const until = async (
    id: Parameters<typeof getWorkstream>[1],
    done: (state: string) => boolean,
    max = 10,
  ) => {
    for (let i = 0; i < max && !done(ws(id).state); i += 1) {
      engine().launch(id);
      await engine().runner.idle();
    }
  };

  /** The `workstream.changed` events that marked a run as handing off, in order (`handingOff` is true on them). */
  const handoffAsks = (id?: Parameters<typeof getWorkstream>[1]) =>
    listEventsAfter(engine().store.db, 0, 1000).filter(
      (e) =>
        e.type === 'workstream.changed' &&
        e.data['handingOff'] === true &&
        (id === undefined || e.entityId === id),
    );
  return { ws, handoffAsks, skipsOf, everWaited, transitions, moveTo, requeue, until };
}
