import {
  mintId,
  type ProjectId,
  type TaskDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  insertBuilderMessage,
  insertPass,
  insertTask,
  insertWorkstream,
  type WriteContext,
} from '@10db/db';
import type { TestEngine } from './engine';
import { gitIn } from './fixtures';

/** A project with one page. */
export const PAGE_AREAS = {
  gateCommand: null,
  areas: [{ name: 'settings', globs: ['src/settings/**'], role: 'page' as const, route: '/x' }],
};
export const PAGE_TITLE = 'Settings: tidy the form';
export const PASS_BRANCH = '10db/polish-abc123';

/** The row of an open pass with no copy, holding `taskIds`. */
export function openPassRow(
  ctx: WriteContext,
  pass: {
    readonly projectId: ProjectId;
    readonly startSha: string;
    readonly taskIds: readonly TaskId[];
    readonly name?: string;
    readonly branch?: string;
  },
): ReturnType<typeof insertPass> {
  return insertPass(ctx, {
    id: mintId('Pass'),
    projectId: pass.projectId,
    name: pass.name ?? 'Polish',
    pageCap: 4,
    returnBranch: 'main',
    startSha: pass.startSha,
    copyId: null,
    copyState: 'gone',
    teardownCommand: null,
    teardownSha: null,
    branch: pass.branch ?? PASS_BRANCH,
    baseBranch: 'main',
    repo: null,
    taskIds: [...pass.taskIds],
  });
}

/**
 * Switches the engine's folder to the pass's branch and opens a pass holding one page whose task the
 * builder has written `message` to. The caller launches the run.
 */
export function seedPagePass(
  engine: TestEngine,
  message: string,
): { task: TaskDto; pass: ReturnType<typeof insertPass>['pass']; id: WorkstreamId } {
  const startSha = gitIn(engine.repoPath, 'rev-parse', 'HEAD');
  gitIn(engine.repoPath, 'switch', '-q', '-c', PASS_BRANCH);
  return engine.state.write((ctx) => {
    const task = insertTask(ctx, engine.project.id, {
      title: PAGE_TITLE,
      acceptanceCriteria: ['x'],
      areas: ['settings'],
    });
    const opened = openPassRow(ctx, {
      projectId: engine.project.id,
      startSha,
      taskIds: [task.id],
    });
    const ws = insertWorkstream(ctx, task.id, {
      batchId: opened.batch.id,
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    });
    insertBuilderMessage(ctx, task.id, { body: message, files: [] });
    return { task, pass: opened.pass, id: ws.id };
  });
}
