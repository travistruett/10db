import {
  ClaimKind,
  EventType,
  implementationReportFor,
  type ContextPack,
  type TaskId,
  type DecisionId,
  type PrincipleId,
  type ProjectId,
  type SessionId,
  type WorkstreamDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  activeClaims,
  askedQuestionOf,
  directPrerequisites,
  findPersonByHandle,
  getHandoff,
  getInboxItem,
  getTask,
  latestHandoffForStep,
  listDecisions,
  listPrinciples,
  markTaskContextPacked,
  searchDecisionIds,
  searchPrincipleIds,
  type DbReader,
  type EmitInput,
  type WriteContext,
} from '@10db/db';
import {
  CONTEXT_PACK_BUDGET_TOKENS,
  decisionHit,
  PACK_SEARCH_LIMIT,
  packKnowledge,
  principleHit,
  workstreamAreas,
} from '../knowledge';
import { approvedMockupsOf, buildPlanContext } from '../plan-record';
import { renderPlanContext } from './plan-context-text';

/** The name of a stakeholder who answered, from the handle stored on the answer; null for the builder. */
function answerer(db: DbReader, handle: string | undefined): string | null {
  if (handle === undefined) return null;
  return findPersonByHandle(db, handle)?.name ?? handle;
}

/**
 * The task's search hits among the principles and among the decisions, best first. An index the startup
 * check could not rebuild throws here; with no hits the pack falls back to its order without them (the
 * area's records, then the newest) instead of failing the session's briefing, so no caller needs to know
 * the index is broken.
 */
function rankedForTask(
  db: DbReader,
  projectId: ProjectId,
  query: string,
): { readonly principles: PrincipleId[]; readonly decisions: DecisionId[] } {
  const orNone = <T>(search: () => T[]): T[] => {
    try {
      return search();
    } catch {
      return [];
    }
  };
  const q = { projectId, query, limit: PACK_SEARCH_LIMIT };
  return {
    principles: orNone(() => searchPrincipleIds(db, q)),
    decisions: orNone(() => searchDecisionIds(db, q)),
  };
}

/** The most prerequisites a pack lists, and the most of each title, to keep a brief's cost flat. */
const PREREQUISITES_SHOWN = 10;
const PREREQUISITE_TITLE_MAX = 120;

function prerequisitesOf(db: DbReader, workstream: WorkstreamDto): ContextPack['prerequisites'] {
  const { tasks, total } = directPrerequisites(db, workstream, PREREQUISITES_SHOWN);
  if (total === 0) return null;
  return {
    tasks: tasks.map((t) => ({ ...t, title: t.title.slice(0, PREREQUISITE_TITLE_MAX) })),
    omitted: total - tasks.length,
  };
}

/**
 * Deterministic, budgeted context for a session (spec §9): the task, its live claims, the handoff to
 * continue from, any answer waiting to be delivered, and the knowledge that applies to the task: the
 * policies and heuristics in scope, then the decisions relevant to it, in a token budget.
 */
export function buildContextPack(
  db: DbReader,
  workstream: WorkstreamDto,
  budgetTokens: number = CONTEXT_PACK_BUDGET_TOKENS,
  opts: {
    /** The base the session reads; a first session's row has none until its session is written. */
    readonly base?: string;
  } = {},
): ContextPack {
  const task = getTask(db, workstream.taskId);
  const action = workstream.nextAction;
  const handoff =
    action.kind === 'continue_from_handoff'
      ? getHandoff(db, action.handoffId)
      : latestHandoffForStep(db, workstream);
  const answered = action.kind === 'answer' ? getInboxItem(db, action.inboxId) : null;
  const { projectId } = workstream;
  const ranked = rankedForTask(db, projectId, `${task.title} ${task.description}`);
  const k = packKnowledge({
    areas: workstreamAreas(db, workstream),
    principles: listPrinciples(db, { projectId }),
    rankedPrinciples: ranked.principles,
    decisions: listDecisions(db, { projectId }),
    ranked: ranked.decisions,
    budgetTokens,
  });
  const shown = k.policies.length + k.heuristics.length + k.decisions.length;
  return {
    task: {
      title: task.title,
      description: task.description,
      acceptanceCriteria: task.acceptanceCriteria,
    },
    // The folder claim owns no path, so a lane is not told about it.
    claims: activeClaims(db, workstream.id)
      .filter((c) => c.kind !== ClaimKind.Folder)
      .map((c) => ({ kind: c.kind, name: c.name })),
    handoff,
    pendingAnswer: answered?.answer
      ? {
          question: askedQuestionOf(answered),
          answer: answered.answer.choice,
          note: answered.answer.note ?? null,
          answeredBy: answerer(db, answered.answer.answeredBy),
          via: answered.answer.via ?? 'inbox',
          words: answered.answer.words ?? null,
          conversation: answered.answer.conversation ?? [],
        }
      : null,
    knowledge: {
      policies: k.policies.map(principleHit),
      heuristics: k.heuristics.map(principleHit),
      decisions: k.decisions.map(decisionHit),
      budget: k.budgetTokens,
      budgetUsed: k.usedTokens,
      dropped: { ...k.dropped },
      droppedCount: k.dropped.policies + k.dropped.heuristics + k.dropped.decisions,
      leftOut: {
        policies: k.leftOut.policies.map((p) => ({ id: p.id, topicKey: p.topicKey })),
        decisions: k.leftOut.decisions.map((d) => ({ id: d.id, question: d.question })),
      },
      empty: shown === 0,
    },
    plan: buildPlanContext(db, workstream, opts.base === undefined ? {} : { base: opts.base }),
    mockups: approvedMockupsOf(db, task.id),
    implementationReport: implementationReportFor(workstream.steps, workstream.stepIndex),
    prerequisites: prerequisitesOf(db, workstream),
  };
}

/**
 * Keeps the Plan block the brief carried, verbatim, on the task; the caller writes it with the
 * `context.packed` it rides on.
 */
export function recordPlanPacked(
  ctx: WriteContext,
  taskId: TaskId,
  workstreamId: WorkstreamId,
  pack: ContextPack,
): void {
  if (pack.plan === null) return;
  markTaskContextPacked(ctx, taskId, {
    text: renderPlanContext(pack.plan).join('\n'),
    workstreamId,
  });
}

/** Why a pack was injected: a new conversation, a resumed one, or an emergency compaction (spec §9). */
export const PackReason = { Start: 'start', Resume: 'resume', Compaction: 'compaction' } as const;
export type PackReason = (typeof PackReason)[keyof typeof PackReason];

/** The event that records what an injected pack used and left out (spec §9). */
export function contextPackedEvent(
  sessionId: SessionId,
  workstreamId: WorkstreamId,
  pack: ContextPack,
  reason: PackReason,
): EmitInput {
  const k = pack.knowledge;
  return {
    type: EventType.ContextPacked,
    entityType: 'session',
    entityId: sessionId,
    data: {
      workstreamId,
      reason,
      budget: k.budget,
      budgetUsed: k.budgetUsed,
      dropped: { ...k.dropped },
      policiesLeftOut: k.leftOut.policies.map((p) => p.id),
      principles: [...k.policies, ...k.heuristics].map((p) => p.id),
      decisions: k.decisions.map((d) => d.id),
      plan:
        pack.plan === null
          ? null
          : {
              shapeId: pack.plan.shapeId,
              revisionId: pack.plan.revisionId,
              section: pack.plan.section.ref,
              included: [
                ...pack.plan.decisions.map((d) => ({ key: d.key, version: null })),
                ...pack.plan.names.map((n) => ({ key: n.key, version: n.version })),
                ...pack.plan.facts.map((f) => ({ key: f.key, version: f.version })),
                ...pack.plan.intent.map((i) => ({ key: i.key, version: i.version })),
              ],
              findings: pack.plan.findings.map((f) => ({ key: f.key, state: 'open' })),
              notIncluded: [...pack.plan.notIncluded],
              budget: pack.plan.budget,
              used: pack.plan.used,
            },
    },
  };
}
