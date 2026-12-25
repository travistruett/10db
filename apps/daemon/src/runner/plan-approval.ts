import {
  BUILDER_OWNS_LABELS,
  BuilderOwns,
  CardDecider,
  PlanChoice,
  StepRole,
  Verdict,
  WorkstreamState,
  decisionDetail,
  withBrief,
  type BuilderCall,
  type CardBrief,
  type InboxOption,
  type InboxItemDto,
  type ProjectId,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  insertInboxItem,
  openItemsForWorkstream,
  updateInboxItem,
  type DbReader,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import { fitSentence, fitTitle, raisedAsCardLine } from '../inbox';

/** What the builder is asked to approve before a task's Build starts. */
export interface PlanApproval {
  readonly workstreamId: WorkstreamId;
  readonly projectId: ProjectId;
  readonly taskTitle: string;
  readonly plan: string;
  /** Why the plan did not go ahead by itself: a clause after "Raised as a card because". */
  readonly reason?: string;
  /** Which of the seven the card is; product and taste when the plan named none. */
  readonly owns?: BuilderOwns;
}

/** The plan the workstream's Plan step recorded, as the builder is shown it. */
export function planOf(row: WorkstreamRow): string {
  const upTo = row.steps.slice(0, row.stepIndex + 1);
  const planStep = upTo.findLast((s) => s.role === StepRole.Plan);
  return planStep?.result?.summary ?? 'The plan step recorded no plan.';
}

/** The live `plan` card of a workstream, if the builder has not finished with it. */
export function livePlanCard(db: DbReader, workstreamId: WorkstreamId): InboxItemDto | undefined {
  return openItemsForWorkstream(db, workstreamId).find((item) => item.kind === 'plan');
}

const OPTIONS: readonly InboxOption[] = [
  { label: PlanChoice.Approve, description: 'Starts the agent building to this plan.' },
  { label: PlanChoice.SendBack, description: 'Has the agent plan it again with your note.' },
];

/** What the card opens with; why the plan came to the builder is the body's line, which may quote the plan's own calls. */
const PLAN_BRIEF: CardBrief = {
  happened: fitSentence('The plan is written, and nothing is built until you say so.'),
  yours: 'Building follows the plan, so only you can say whether it is the right one.',
  did: ['Ran the plan step to the end.'],
  ifLeft: 'The task waits, with no agent running, until you answer.',
};

const planBody = (approval: PlanApproval): string =>
  [
    approval.plan,
    ...(approval.reason === undefined ? [] : [raisedAsCardLine(approval.reason)]),
    'Start building if the plan looks right, or send it back with a note.',
  ].join('\n\n');

/**
 * Asks the builder to approve a finished plan. A workstream has at most one live plan card, so a
 * restart finds the first and raises nothing new; a card that shows an older plan is brought up to
 * the plan being approved, so the builder never approves one they were not shown.
 */
export function raisePlanApproval(ctx: WriteContext, approval: PlanApproval): InboxItemDto {
  const existing = livePlanCard(ctx.tx, approval.workstreamId);
  if (existing) {
    if (existing.body === planBody(approval)) return existing;
    return updateInboxItem(ctx, existing.id, { body: planBody(approval) });
  }
  return insertInboxItem(ctx, {
    projectId: approval.projectId,
    kind: 'plan',
    title: fitTitle("A task's plan is ready. Start building?"),
    body: planBody(approval),
    options: [...OPTIONS],
    recommendation: null,
    category: 'product',
    urgency: 'normal',
    detail: withBrief(
      {
        workstreamId: approval.workstreamId,
        ...decisionDetail({
          decider: CardDecider.Builder,
          owns: approval.owns ?? BuilderOwns.ProductAndTaste,
        }),
      },
      PLAN_BRIEF,
      OPTIONS,
    ),
    foldKey: null,
    targets: [{ workstreamId: approval.workstreamId, sessionId: null }],
  });
}

/** True while the run is held on its plan card: no session, no lane, only the builder can move it. */
export function waitsForPlanApproval(row: WorkstreamRow): boolean {
  return (
    row.state === WorkstreamState.Held &&
    row.currentSessionId === null &&
    row.nextAction.kind === 'plan_approval'
  );
}

/** Whether a plan the builder would approve goes ahead by itself, or why it is the builder's card. */
export type PlanGate =
  | { readonly kind: 'ahead' }
  | { readonly kind: 'card'; readonly reason: string; readonly owns: BuilderOwns }
  | { readonly kind: 'replan'; readonly reason: string };

const callLines = (calls: readonly BuilderCall[]): string =>
  calls
    .map((c) => {
      const owns = BUILDER_OWNS_LABELS[c.owns];
      return owns === null ? c.call : `${c.call} (${owns})`;
    })
    .join('; ');

const cardFor = (reason: string, owns: BuilderOwns = BuilderOwns.ProductAndTaste): PlanGate => ({
  kind: 'card',
  reason,
  owns,
});

/**
 * Decides, before step `to` (Build) starts, whether a plan whose rigor asks for the builder's approval goes
 * ahead without a card (spec 2026-11-27 §3, "Plan ready"). It goes ahead only when the latest plan said its
 * brief needs nothing from the builder, a Plan Review after it approved, and that review said it found no call of
 * the builder's the brief left out. Anything unsaid is doubt, and doubt is the builder's. `asking` is the builder's
 * Ask Me Next Time for this rule.
 *
 * A loop run has no builder to ask: `loop` ignores `asking`, and doubt sends the plan back to its planner while
 * `replansLeft`, then goes ahead. A call the plan or its review names is still the builder's card.
 */
export function planGate(
  steps: readonly WorkstreamStep[],
  to: number,
  asking: boolean,
  loop?: { readonly replansLeft: boolean },
): PlanGate {
  const doubt = (reason: string): PlanGate => {
    if (loop === undefined) return cardFor(reason);
    return loop.replansLeft ? { kind: 'replan', reason } : { kind: 'ahead' };
  };
  if (asking && loop === undefined) return cardFor('you asked to see plans before they are built');
  const before = steps.slice(0, to);
  const planAt = before.findLastIndex((s) => s.role === StepRole.Plan && s.result !== null);
  const plan = before[planAt]?.result;
  if (plan === undefined || plan === null) return doubt('no plan was recorded');
  if (plan.builderCalls === undefined)
    return doubt("the plan didn't say whether its brief needs you");
  const [first] = plan.builderCalls;
  if (first !== undefined)
    return cardFor(`its brief needs you: ${callLines(plan.builderCalls)}`, first.owns);
  const review = before
    .slice(planAt + 1)
    .findLast((s) => s.role === StepRole.PlanReview && s.result !== null)?.result;
  if (review?.verdict !== Verdict.Approve) return doubt('no plan review approved it');
  const found = review.builderCalls;
  if (found === undefined)
    return doubt("its plan review didn't say whether the plan makes calls of yours");
  const [firstFound] = found;
  if (firstFound !== undefined)
    return cardFor(
      `its plan review found calls of yours the brief leaves out: ${callLines(found)}`,
      firstFound.owns,
    );
  return { kind: 'ahead' };
}
