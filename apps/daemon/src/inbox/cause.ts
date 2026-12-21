import {
  CardDecider,
  DecisionRule,
  EventType,
  isWaitingCard,
  type InboxItemDto,
  type InboxItemId,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getInboxItem,
  getWorkstreamRow,
  liveHeldCard,
  updateInboxItem,
  workOfCards,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import { CardTier } from './card-tier';
import { withoutWait } from './card-waits';
import {
  CAUSE_SYMPTOMS,
  causeSymptomsOf,
  SymptomKind,
  withHoldingUp,
  withOnlySymptoms,
  withSymptom,
} from './cause-detail';
import { openFailedCardFor } from './failed-card';
import { failedCardRewrite, LATER_CHOICE } from './failed-card-choices';
import { attachToGateCrashCause, lookupCrash, openGateCrashCause } from './gate-crash-cause';
import { postNotice } from './notice';

export { SymptomKind };

/**
 * The kinds of card that may attach to a cause instead of being raised. Anything not named here keeps its
 * own card: a question, a proposal, a permission, a guardrail or sensitive path, an acceptance, a
 * watchpoint, money, and every kind added later.
 */
export const ATTACHABLE_SYMPTOMS: Readonly<Record<SymptomKind, boolean>> = {
  [SymptomKind.Stuck]: true,
  [SymptomKind.WaitsOn]: true,
  [SymptomKind.GateHold]: true,
  [SymptomKind.GateCrash]: true,
  [SymptomKind.ClaimWrite]: true,
  [SymptomKind.WorkspaceProposal]: true,
};

/** Whether a card of `kind` may attach to a cause. A kind the table does not name never does. */
export function isAttachable(kind: string): boolean {
  return Object.entries(ATTACHABLE_SYMPTOMS).some(
    ([known, attaches]) => known === kind && attaches,
  );
}

/** A card a raiser would file, offered to a cause first. */
export interface Symptom {
  readonly kind: SymptomKind;
  /** The card's own fold key: the cause keeps one line per key. */
  readonly foldKey: string;
  /** What the cause card says of it. */
  readonly line: string;
  /** The failed run, or the run held on its branch, it waits for, when it is a wait on one. */
  readonly dependencyRunId?: WorkstreamId | null;
}

export interface AttachPlan {
  readonly cardId: InboxItemId;
  /** Whether attaching writes anything: a repeat that says the same changes nothing. */
  readonly changed: boolean;
  /** Whether the symptom is new to the cause. */
  readonly isNew: boolean;
  /**
   * Whether the cause card takes the cause answers (retry, drop, cancel what waits): a failure card does.
   * A run held on its branch has its own answers, which a waiting task does not add to.
   */
  readonly answers: boolean;
}

/**
 * Where `symptom` would attach, read without writing: null when it keeps its own card (not on the
 * allow-list, or no open cause holds it).
 */
export function planAttach(
  db: DbReader,
  projectId: ProjectId,
  symptom: Symptom,
): AttachPlan | null {
  if (!isAttachable(symptom.kind)) return null;
  if (symptom.kind === SymptomKind.GateCrash) {
    const card = openGateCrashCause(db, projectId);
    if (card === undefined) return null;
    const { isNew, same } = lookupCrash(card.detail, symptom.foldKey, symptom.line);
    return { cardId: card.id, isNew, changed: !same, answers: true };
  }
  const dependency = symptom.dependencyRunId ?? null;
  if (dependency === null) return null;
  const run = getWorkstreamRow(db, dependency);
  if (run.projectId !== projectId) return null;
  // A run that ended holding only its branch has one card, and a dependent waits on it as on a failure card.
  const failedCard = openFailedCardFor(db, run);
  const card = failedCard ?? liveHeldCard(db, run) ?? undefined;
  if (card === undefined) return null;
  const held = causeSymptomsOf(card.detail);
  const isNew = !(held?.keys.includes(symptom.foldKey) ?? false);
  const shown = held?.lines.find((l) => l.key === symptom.foldKey);
  return {
    cardId: card.id,
    isNew,
    answers: failedCard !== undefined,
    // A known symptom past the shown lines has no line to compare, so it changes nothing.
    changed: isNew || (shown?.line ?? symptom.line) !== symptom.line,
  };
}

/**
 * Attaches `symptom` to its open cause in the caller's write, or answers null so the raiser files its own
 * card. A new symptom adds a line, counts, and says so in Activity once; a repeat changes nothing.
 */
export function causeFor(
  ctx: WriteContext,
  projectId: ProjectId,
  symptom: Symptom,
): AttachPlan | null {
  const plan = planAttach(ctx.tx, projectId, symptom);
  if (plan !== null && symptom.kind === SymptomKind.GateCrash) {
    attachToGateCrashCause(ctx, projectId, symptom, { open: false });
    return plan;
  }
  if (!plan?.changed) return plan;
  const card = getInboxItem(ctx.tx, plan.cardId);
  const symptoms = withSymptom(causeSymptomsOf(card.detail), {
    key: symptom.foldKey,
    line: symptom.line,
    at: ctx.now,
  });
  // Another task waits on this card now, so it is the builder's: the wait ends in the write that attaches it.
  const detail: Record<string, Json> = { ...withoutWait(card.detail), [CAUSE_SYMPTOMS]: symptoms };
  const rewrite = plan.answers ? failedCardRewrite(card, detail) : null;
  updateInboxItem(ctx, card.id, {
    body: withHoldingUp(card.body, detail),
    ...(rewrite === null
      ? { detail }
      : {
          options: rewrite.options,
          detail: rewrite.detail,
          tier: rewrite.tier,
          decider: rewrite.decider,
        }),
  });
  // A failure that was a status, with nothing to answer, asks the builder now that a task waits on it.
  if (isWaitingCard(card) || rewrite?.nowAsks === true)
    ctx.emit({
      type: EventType.InboxTriaged,
      entityType: 'inbox',
      entityId: card.id,
      data: { routedBy: card.routedBy, toBuilder: true },
    });
  if (plan.isNew)
    postNotice(ctx, {
      tier: CardTier.Notice,
      projectId,
      taskId: null,
      key: `cause:${symptom.foldKey}`,
      tone: 'info',
      line: `${symptom.line} is held up by ${workOfCards(ctx.tx, [card]).get(card.id)?.title ?? 'another task'}`,
      body: `It has no card of its own: it is listed on the card of the task it waits for, which closes it when that card closes. If it is still stuck after that, it gets its own card.`,
      decision: {
        by: CardDecider.Rule,
        rule: DecisionRule.StuckRun,
        confidence: null,
        undo: { state: 'final', reason: 'Nothing was changed: the task keeps waiting' },
      },
    });
  return plan;
}

/**
 * Takes the symptoms that are no longer waiting off a cause card: its `causeSymptoms`, the Holding-up
 * block and the cause answers, in one write. With none left the block and the answers go and no notice
 * is posted. A card that already says the same is not written.
 */
export function pruneCause(
  ctx: WriteContext,
  card: InboxItemDto,
  waitingKeys: ReadonlySet<string>,
  answers = true,
): void {
  const held = causeSymptomsOf(card.detail);
  if (held === null) return;
  const left = withOnlySymptoms(held, waitingKeys);
  const same = left !== null && left.keys.length === held.keys.length;
  // A stored card can still offer Later beside waiting tasks: it is settled even when nothing changed.
  if (same && !(answers && card.options.some((o) => o.label === LATER_CHOICE))) return;
  const rest = Object.fromEntries(
    Object.entries(card.detail ?? {}).filter(([key]) => key !== CAUSE_SYMPTOMS),
  );
  const detail: Record<string, Json> = left === null ? rest : { ...rest, [CAUSE_SYMPTOMS]: left };
  // With no task waiting and no answer of its own left, a failed card is a status again.
  const rewrite = answers ? failedCardRewrite(card, detail) : null;
  updateInboxItem(ctx, card.id, {
    body: withHoldingUp(card.body, detail),
    ...(rewrite === null
      ? { detail }
      : {
          options: rewrite.options,
          detail: rewrite.detail,
          tier: rewrite.tier,
          decider: rewrite.decider,
        }),
  });
}
