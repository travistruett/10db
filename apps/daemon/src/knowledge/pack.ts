import { KnowledgeScope, PrincipleKind, type DecisionId, type PrincipleId } from '@10db/contracts';
import { decisionBullet, principleBullet } from './render';
import { appliesTo, mostSpecific, specificity } from './scope';

/** Kept small: an always-loaded core memory that grew failed a held-out eval (spec §9). */
export const CONTEXT_PACK_BUDGET_TOKENS = 1500;
/** A rough estimate that needs no tokenizer; the budget is a ceiling, not a measurement. */
export const CHARS_PER_TOKEN = 4;
/** How many search hits for the task are considered. */
export const PACK_SEARCH_LIMIT = 20;
/** How many recent decisions, beyond the area decisions, stand in when nothing matches the task. */
export const PACK_RECENT_LIMIT = 5;
/** How many decisions that did not fit are named, so the session can look the closest ones up. */
export const PACK_LEFT_OUT_DECISIONS = 3;

export interface PackPrinciple {
  readonly id: PrincipleId;
  readonly statement: string;
  readonly kind: PrincipleKind;
  readonly topicKey: string;
  readonly scope: KnowledgeScope;
  readonly area: string | null;
}

export interface PackDecision {
  readonly id: DecisionId;
  readonly question: string;
  readonly choice: string;
  readonly rationale: string;
  readonly scope: KnowledgeScope;
  readonly area: string | null;
}

export interface PackInput {
  /** The areas the task lists plus the areas the workstream holds live claims on. */
  readonly areas: readonly string[];
  /** Current confirmed principles of the project and the builder's own. */
  readonly principles: readonly PackPrinciple[];
  /** Current decisions of the project and the builder's own, newest first. */
  readonly decisions: readonly PackDecision[];
  /** Search hits for the task among those principles, best first. */
  readonly rankedPrinciples: readonly PrincipleId[];
  /** Search hits for the task among those decisions, best first. */
  readonly ranked: readonly DecisionId[];
  readonly budgetTokens: number;
}

export interface PackShelves {
  readonly policies: number;
  readonly heuristics: number;
  readonly decisions: number;
}

export interface KnowledgePack {
  readonly policies: readonly PackPrinciple[];
  readonly heuristics: readonly PackPrinciple[];
  readonly decisions: readonly PackDecision[];
  readonly budgetTokens: number;
  readonly usedTokens: number;
  readonly dropped: PackShelves;
  /** What did not fit and is named to the session: every policy, and the decisions closest to the task. */
  readonly leftOut: {
    readonly policies: readonly PackPrinciple[];
    readonly decisions: readonly PackDecision[];
  };
}

// The cost of an item is the line a session reads, so the budget counts what is rendered, id and scope too.
export const principleTokens = (p: PackPrinciple): number =>
  Math.ceil(principleBullet(p).length / CHARS_PER_TOKEN);
export const decisionTokens = (d: PackDecision): number =>
  Math.ceil(decisionBullet(d).length / CHARS_PER_TOKEN);

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The order principles are packed in, since the first ones fit and the last may not: the task's areas'
 * own, then those that match the task's words, best first, then the rest, the project's before the
 * builder's own. A tie goes to the newer one (ids sort by when they were made).
 */
function byRelevance(ranked: readonly PrincipleId[]) {
  const rank = new Map(ranked.map((id, i) => [id, i]));
  const isArea = (p: PackPrinciple): number => (p.scope === KnowledgeScope.Area ? 0 : 1);
  const rankOf = (p: PackPrinciple): number => rank.get(p.id) ?? ranked.length;
  return (a: PackPrinciple, b: PackPrinciple): number =>
    isArea(a) - isArea(b) ||
    rankOf(a) - rankOf(b) ||
    specificity(b.scope) - specificity(a.scope) ||
    compareText(b.id, a.id);
}

/**
 * Area-matched hits, other hits by rank, then area decisions without a hit. With no hit that applies
 * (nothing matched, or the index is broken): the area decisions, then the newest others.
 */
function relevantDecisions(input: PackInput): PackDecision[] {
  const applying = input.decisions.filter((d) => appliesTo(d, input.areas));
  const isArea = (d: PackDecision): boolean => d.scope === KnowledgeScope.Area;
  const byId = new Map(applying.map((d) => [d.id, d]));
  const hits = input.ranked.flatMap((id) => {
    const d = byId.get(id);
    return d ? [d] : [];
  });
  if (hits.length === 0) {
    const others = applying.filter((d) => !isArea(d));
    return [...applying.filter(isArea), ...others.slice(0, PACK_RECENT_LIMIT)];
  }
  const hitIds = new Set(hits.map((d) => d.id));
  return [
    ...hits.filter(isArea),
    ...hits.filter((d) => !isArea(d)),
    ...applying.filter((d) => isArea(d) && !hitIds.has(d.id)),
  ];
}

/** Keeps each item that still fits, in order, skipping one that doesn't (the next may be smaller). */
function fill<T>(items: readonly T[], size: (item: T) => number, room: { left: number }) {
  const kept: T[] = [];
  const dropped: T[] = [];
  for (const item of items) {
    const n = size(item);
    if (n > room.left) {
      dropped.push(item);
      continue;
    }
    kept.push(item);
    room.left -= n;
  }
  return { kept, dropped };
}

/**
 * The knowledge part of the context pack (spec §9): confirmed policies in scope, then heuristics, then
 * the decisions relevant to the task, filled greedily into the budget. Beliefs are context for
 * find_knowledge, not rules, so they are not packed; they are dropped before the most specific record
 * per key is chosen, so an area belief can't hide a project policy. Deterministic for the same rows in
 * any order.
 */
export function packKnowledge(input: PackInput): KnowledgePack {
  const rules = input.principles.filter((p) => p.kind !== PrincipleKind.Belief);
  const principles = mostSpecific(rules, input.areas).toSorted(byRelevance(input.rankedPrinciples));
  const room = { left: input.budgetTokens };
  const policies = fill(
    principles.filter((p) => p.kind === PrincipleKind.Policy),
    principleTokens,
    room,
  );
  const heuristics = fill(
    principles.filter((p) => p.kind === PrincipleKind.Heuristic),
    principleTokens,
    room,
  );
  const decisions = fill(relevantDecisions(input), decisionTokens, room);
  return {
    policies: policies.kept,
    heuristics: heuristics.kept,
    decisions: decisions.kept,
    budgetTokens: input.budgetTokens,
    usedTokens: input.budgetTokens - room.left,
    dropped: {
      policies: policies.dropped.length,
      heuristics: heuristics.dropped.length,
      decisions: decisions.dropped.length,
    },
    leftOut: {
      policies: policies.dropped,
      decisions: decisions.dropped.slice(0, PACK_LEFT_OUT_DECISIONS),
    },
  };
}
