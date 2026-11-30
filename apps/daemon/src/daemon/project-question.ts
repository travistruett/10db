import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Effort,
  harnessOf,
  isModelTier,
  ModelTier,
  Provider,
  StepRole,
  type AccountId,
  type ProjectId,
} from '@10db/contracts';
import {
  findAccountRow,
  getAccountRow,
  getProject,
  listAccountModels,
  type AccountRow,
  type DbReader,
} from '@10db/db';
import { capStatus, unready } from '../accounts';
import type { Clock } from '../clock';
import type { Launcher } from '../environment';
import { chooseModel } from '../routing';
import type { AgentAdapter } from '../sessions';
import { routingInputs } from '../team';

export interface ProjectQuestionDeps {
  readonly adapter: Pick<AgentAdapter, 'complete'>;
  readonly launcher: Pick<Launcher, 'session'>;
  readonly db: DbReader;
  readonly clock: Pick<Clock, 'now'>;
  /** Whether the account is paused (a usage limit, its monthly cap or a refusal). */
  readonly paused: (accountId: AccountId) => boolean;
  /** Where each question gets its own empty folder to start in. */
  readonly scratchRoot: string;
  /** Whether the pinned Codex copy is ready, so a Codex account's question can start. */
  readonly codexReady: () => boolean;
}

/** One question asked of a project's account, with no tool, in a new empty folder. */
export type ProjectQuestion =
  | {
      readonly kind: 'ready';
      /** The model the question runs on, as the account launches it. */
      readonly model: string;
      /** Asks once and answers the model's text; rejects on a timeout, a withdrawal or a failed start. */
      readonly ask: (
        prompt: string,
        opts: { readonly signal?: AbortSignal; readonly timeoutMs: number },
      ) => Promise<string>;
    }
  | { readonly kind: 'declined'; readonly reason: 'no_account' | 'failed' };

/**
 * Prepares a question on the project's own account, at its Efficient tier and low effort, and never the default
 * account: the project's account is the builder's billing line. An unready, paused or over-cap account is
 * `no_account`; a Codex account while the pinned Codex copy isn't ready is `failed`. Every account asks through
 * `adapter.complete`, a tool-locked one-shot on each harness. Throws only what reading the project or account throws.
 */
export function prepareProjectQuestion(
  deps: ProjectQuestionDeps,
  projectId: ProjectId,
): ProjectQuestion {
  const project = getProject(deps.db, projectId);
  const account = getAccountRow(deps.db, project.accountId);
  const refused = refusal(deps, account);
  if (refused !== null) return refused;
  const choice = chooseModel({
    ...routingInputs(deps.db, project),
    def: { role: StepRole.Plan, need: 0 },
    requirements: [{ kind: 'automatic' }],
    effort: Effort.Low,
    fallback: null,
    pinned: false,
    task: { modelSetting: { kind: 'tier', tier: ModelTier.Efficient }, effortPin: Effort.Low },
    project,
    byScore: false,
  });
  if (isModelTier(choice.model)) return { kind: 'declined', reason: 'no_account' };
  return asked(deps, account, choice.model);
}

/**
 * Prepares a question on `accountId` itself, on `model` (a model id or launch id its list holds) at low effort: the
 * plan login decisions run on. Declined as `prepareProjectQuestion` declines, and when the account is unknown or
 * archived. Throws only what reading the account's models throws.
 */
export function prepareAccountQuestion(
  deps: ProjectQuestionDeps,
  accountId: AccountId,
  model: string,
): ProjectQuestion {
  const account = findAccountRow(deps.db, accountId);
  if (account === undefined || account.archived) return { kind: 'declined', reason: 'no_account' };
  const refused = refusal(deps, account);
  if (refused !== null) return refused;
  const listed = listAccountModels(deps.db, account.id).find(
    (m) => m.launchId === model || m.model === model,
  );
  return asked(deps, account, listed?.model ?? model);
}

/** Why the account can't take a question now: unready, paused or over its cap, or a Codex copy not ready. */
function refusal(
  deps: ProjectQuestionDeps,
  account: AccountRow,
): Extract<ProjectQuestion, { readonly kind: 'declined' }> | null {
  const cap = capStatus(deps.db, account, deps.clock.now());
  const overCap = cap !== null && cap.spentUsd >= cap.capUsd;
  if (unready(account) !== null || deps.paused(account.id) || overCap)
    return { kind: 'declined', reason: 'no_account' };
  if (harnessOf(account) === Provider.Codex && !deps.codexReady())
    return { kind: 'declined', reason: 'failed' };
  return null;
}

/** The one-shot question on `account`, on the model routing named. */
function asked(deps: ProjectQuestionDeps, account: AccountRow, model: string): ProjectQuestion {
  const launch = deps.launcher.session(account, model, listAccountModels(deps.db, account.id));
  return {
    kind: 'ready',
    model: launch.model,
    ask: async (prompt, { signal, timeoutMs }) => {
      const cwd = await mkdtemp(join(deps.scratchRoot, 'question-'));
      try {
        return await deps.adapter.complete({
          cwd,
          prompt,
          model: launch.model,
          env: launch.env,
          account: launch.expect,
          effort: Effort.Low,
          timeoutMs,
          ...(signal === undefined ? {} : { signal }),
        });
      } finally {
        await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}
