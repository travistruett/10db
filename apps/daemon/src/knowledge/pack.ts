import type { KnowledgeScope } from '@10db/contracts';
import {
  PrincipleKind,
  type DecisionId,
  type KnowledgeTags,
  type PrincipleId,
} from '@10db/contracts';
import { Fit, fitOf, isPlaced, principlesFor, type Work } from './matching';
import { decisionBullet, principleBullet } from './render';
import { specificity } from './scope';

/** Kept small: an always-loaded core memory that grew failed a held-out eval (spec §9). */
export const CONTEXT_PACK_BUDGET_TOKENS = 1500;
/** A rough estimate that needs no tokenizer; the budget is a ceiling, not a measurement. */
export const CHARS_PER_TOKEN = 4;
/** How many search hits for the task are considered. */
export const PACK_SEARCH_LIMIT = 20;
/** How many recent decisions, beyond the placed ones, stand in when nothing matches the task. */
export const PACK_RECENT_LIMIT = 5;
/** How many decisions that did not fit are named, so the session can look the closest ones up. */
export const PACK_LEFT_OUT_DECISIONS = 3;
/** What decisions may take before the principles that only might apply: one or two of them. */
export const PACK_DECISIONS_FIRST_TOKENS = 300;

export interface PackPrinciple {
  readonly id: PrincipleId;
  readonly statement: string;
  readonly kind: PrincipleKind;
  readonly topicKey: string;
  readonly scope: KnowledgeScope;
  readonly area: string | null;
  readonly tags: KnowledgeTags;
}

export interface PackDecision {
  readonly id: DecisionId;
  readonly question: string;
  readonly choice: string;
  readonly rationale: string;
  readonly scope: KnowledgeScope;
  readonly area: string | null;
  readonly tags: KnowledgeTags;
}

export interface PackInput {
  /** What is known of the session's work, which decides the records that are for it. */
  readonly work: Work;
  /** Current confirmed principles of the project and the builder's own. */
  readonly principles: readonly PackPrinciple[];
  /** Search hits for the task among those principles, best first. */
  readonly rankedPrinciples: readonly PrincipleId[];
  /** Current decisions of the project and the builder's own, newest first. */
  readonly decisions: readonly PackDecision[];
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
  /** Everything that did not fit, whether or not the session is told of it by name. */
  readonly noRoom: {
    readonly principles: readonly PackPrinciple[];
    readonly decisions: readonly PackDecision[];
  };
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
 * The order principles are packed in, since the first ones fit and the last may not: those meant for this
 * place or kind of work, then those that match the task's words, best first, then the rest, the project's
 * before the builder's own. A tie goes to the newer one (ids sort by when they were made).
 */
function byRelevance(ranked: readonly PrincipleId[]) {
  const rank = new Map(ranked.map((id, i) => [id, i]));
  const rankOf = (p: PackPrinciple): number => rank.get(p.id) ?? ranked.length;
  return (a: PackPrinciple, b: PackPrinciple): number =>
    Number(isPlaced(b)) - Number(isPlaced(a)) ||
    rankOf(a) - rankOf(b) ||
    specificity(b.scope) - specificity(a.scope) ||
    compareText(b.id, a.id);
}

/**
 * The decisions that are for this work: placed hits, other hits by rank, then placed ones without a hit.
 * With no hit that applies (nothing matched, or the index is broken): the placed ones, then the newest
 * others. One that only might apply is taken when it is a hit.
 */
function relevantDecisions(input: PackInput): PackDecision[] {
  const fits = new Map(input.decisions.map((d) => [d.id, fitOf(d, input.work)]));
  const applying = input.decisions.filter((d) => fits.get(d.id) !== Fit.No);
  const isMeant = (d: PackDecision): boolean => isPlaced(d) && fits.get(d.id) === Fit.Sure;
  const byId = new Map(applying.map((d) => [d.id, d]));
  const hits = input.ranked.flatMap((id) => {
    const d = byId.get(id);
    return d ? [d] : [];
  });
  if (hits.length === 0) {
    const others = applying.filter((d) => !isPlaced(d));
    return [...applying.filter(isMeant), ...others.slice(0, PACK_RECENT_LIMIT)];
  }
  const hitIds = new Set(hits.map((d) => d.id));
  return [
    ...hits.filter(isMeant),
    ...hits.filter((d) => !isMeant(d)),
    ...applying.filter((d) => isMeant(d) && !hitIds.has(d.id)),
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
 * The knowledge part of the context pack (spec §9), filled greedily into the budget: the principles that
 * are surely for this work, policies before heuristics; a decision or two; the principles that only might
 * be, so that a policy 10db is unsure of is still read; then the other decisions. Beliefs are context for
 * find_knowledge, not rules, so they are not packed, and they are set aside before the most specific
 * principle per key is chosen (`principlesFor`), so one can't hide a rule.
 * Deterministic for the same rows in any order.
 */
export function packKnowledge(input: PackInput): KnowledgePack {
  const rules = input.principles.filter((p) => p.kind !== PrincipleKind.Belief);
  const relevance = byRelevance(input.rankedPrinciples);
  const principles = principlesFor(rules, input.work).toSorted((a, b) =>
    relevance(a.principle, b.principle),
  );
  const room = { left: input.budgetTokens };
  const fillKind = (kind: PrincipleKind, fit: Fit) =>
    fill(
      principles.flatMap((p) => (p.principle.kind === kind && p.fit === fit ? [p.principle] : [])),
      principleTokens,
      room,
    );
  const surePolicies = fillKind(PrincipleKind.Policy, Fit.Sure);
  const sureHeuristics = fillKind(PrincipleKind.Heuristic, Fit.Sure);

  const decisions = relevantDecisions(input);
  const early = { left: Math.min(room.left, PACK_DECISIONS_FIRST_TOKENS) };
  const before = early.left;
  const first = fill(decisions, decisionTokens, early);
  room.left -= before - early.left;

  const unsurePolicies = fillKind(PrincipleKind.Policy, Fit.Unsure);
  const unsureHeuristics = fillKind(PrincipleKind.Heuristic, Fit.Unsure);
  const rest = fill(first.dropped, decisionTokens, room);

  const policiesOut = [...surePolicies.dropped, ...unsurePolicies.dropped];
  const heuristicsOut = [...sureHeuristics.dropped, ...unsureHeuristics.dropped];
  return {
    policies: [...surePolicies.kept, ...unsurePolicies.kept],
    heuristics: [...sureHeuristics.kept, ...unsureHeuristics.kept],
    decisions: [...first.kept, ...rest.kept],
    budgetTokens: input.budgetTokens,
    usedTokens: input.budgetTokens - room.left,
    dropped: {
      policies: policiesOut.length,
      heuristics: heuristicsOut.length,
      decisions: rest.dropped.length,
    },
    noRoom: { principles: [...policiesOut, ...heuristicsOut], decisions: rest.dropped },
    leftOut: {
      policies: policiesOut,
      decisions: rest.dropped.slice(0, PACK_LEFT_OUT_DECISIONS),
    },
  };
}
