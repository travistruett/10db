import {
  isModelTier,
  signInHarnessOf,
  StepRole,
  type SessionId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  findModelProfileOfModel,
  getAccountRow,
  getProject,
  getSession,
  getTask,
  getWorkstreamRow,
  type DbReader,
} from '@10db/db';
import { resolveStep, resolveSteps } from '../routing';
import { capabilitiesOf } from '../sessions';
import { playbookInputs, routingInputs } from '../team';
import type { GapCovers } from './capability-gaps';
import { requireHarness } from '@10db/contracts';

/** How a Review step still on a tier is named: the router picks the model when the step starts. */
const ROUTER_PICKS = 'the model its router picks';

/**
 * What already covers a request for a review, the gate or the builder in this run. The Review step is resolved
 * against what the account offers now, so the refusal never names a tier or a model the account lost.
 */
export function gapCoversOf(
  db: DbReader,
  run: { readonly workstreamId: WorkstreamId; readonly sessionId: SessionId },
): GapCovers {
  const row = getWorkstreamRow(db, run.workstreamId);
  const session = getSession(db, run.sessionId);
  const account = getAccountRow(db, session.accountId);
  const subagents = capabilitiesOf(
    { kind: account.kind, harness: requireHarness(account) },
    session.model,
  ).subagents;
  const planned = row.steps.find((step) => step.role === StepRole.Review);
  if (planned === undefined) return { reviewStep: false, otherReviewModel: null, subagents };
  const project = getProject(db, row.projectId);
  const task = getTask(db, row.taskId);
  const inputs = routingInputs(db, {
    accountId: account.id,
    harness: signInHarnessOf(account.kind),
  });
  const playbook = resolveSteps({
    rigor: task.effectiveRigor,
    taskKinds: task.kinds,
    ...playbookInputs(db, project.id),
  }).find((s) => s.role === StepRole.Review);
  const step = resolveStep(planned, account, inputs.profiles, inputs.accountModels ?? [], {
    plannedTier: findModelProfileOfModel(db, planned.model)?.tier ?? undefined,
    task,
    project,
    effort: playbook?.effort ?? null,
    fallback: playbook?.fallback ?? null,
    tierOverrides: inputs.tierOverrides,
  });
  const named = isModelTier(step.model) ? ROUTER_PICKS : step.model;
  return {
    reviewStep: true,
    otherReviewModel: named === session.model ? null : named,
    subagents,
  };
}
