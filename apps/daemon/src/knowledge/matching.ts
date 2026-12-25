import {
  hasTags,
  isWithin,
  KnowledgeScope,
  type KnowledgeTags,
  type PartPath,
  type WorkStage,
} from '@10db/contracts';
import { appliesTo, specificity, type Scoped } from './scope';

/** Whether a record is for a session's work: surely, perhaps (10db can't tell yet), or not. */
export const Fit = { No: 'no', Unsure: 'unsure', Sure: 'sure' } as const;
export type Fit = (typeof Fit)[keyof typeof Fit];

/** What is known of a session's work when it is briefed. */
export interface Work {
  /** The areas its task lists and the ones it has claimed. */
  readonly areas: readonly string[];
  /** The folders and files it works in, as far as they are known. */
  readonly places: readonly PartPath[];
  /** Whether `places` are all of them, because what it reads is already written. */
  readonly settled: boolean;
  /** The kinds of work its task was given; the judge may have found none, or missed one. */
  readonly kinds: readonly string[];
  /** Where in the work it is; none when it is not a step of a run. */
  readonly stages: readonly WorkStage[];
  /** The task's title and description. */
  readonly text: string;
}

/** Work nothing is known of yet, such as a conversation's. */
export const UNKNOWN_WORK: Work = {
  areas: [],
  places: [],
  settled: false,
  kinds: [],
  stages: [],
  text: '',
};

export interface Tagged extends Scoped {
  readonly tags: KnowledgeTags;
}

/** Whether the text names a part: "apps/web/leader-work" by its path, "leader-work" or "leader work". */
function names(text: string, part: string): boolean {
  const last = part.slice(part.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
  const words = last.split(/[^\p{L}\p{N}]+/u).filter((w) => w !== '');
  if (words.length === 0) return false;
  const phrase = words.join('[^\\p{L}\\p{N}]');
  return new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

/** How a record's place fits the work, with the part and the known place that settled it, where any did. */
export interface PlaceFit {
  readonly fit: Fit;
  readonly part: PartPath | null;
  readonly place: PartPath | null;
}

/**
 * Whether the work is in one of `parts`. Only written work can be outside them all: a task's areas are
 * where it starts, and a session may claim another file later, when its briefing is long read.
 */
export function placeFit(parts: readonly PartPath[], work: Work): PlaceFit {
  if (parts.length === 0) return { fit: Fit.Sure, part: null, place: null };
  const pair = (holds: (part: PartPath, place: PartPath) => boolean) => {
    for (const part of parts)
      for (const place of work.places) if (holds(part, place)) return { part, place };
    return null;
  };
  const inside = pair((part, place) => isWithin(place, part));
  if (inside !== null) return { fit: Fit.Sure, ...inside };
  if (!work.settled) {
    const named = parts.find((part) => names(work.text, part)) ?? null;
    return { fit: named === null ? Fit.Unsure : Fit.Sure, part: named, place: null };
  }
  // A commit can name a folder, which may or may not reach the part inside it.
  const around = pair((part, place) => isWithin(part, place));
  return around === null
    ? { fit: Fit.No, part: null, place: null }
    : { fit: Fit.Unsure, ...around };
}

/** A kind the task was not given is never a no: the kinds are a judge's guess, and a task can have more. */
export const kindFits = (kinds: readonly string[], work: Work): Fit =>
  kinds.length === 0 || kinds.some((k) => work.kinds.includes(k)) ? Fit.Sure : Fit.Unsure;

export function stageFits(stages: readonly WorkStage[], work: Work): Fit {
  if (stages.length === 0 || stages.some((s) => work.stages.includes(s))) return Fit.Sure;
  return work.stages.length === 0 ? Fit.Unsure : Fit.No;
}

/**
 * Whether a record of the task's project, or one of the builder's own, is for this work. Each question it
 * answers must fit, and the least sure answer is the record's.
 */
export function fitOf(record: Tagged, work: Work): Fit {
  if (!appliesTo(record, work.areas)) return Fit.No;
  const { parts, kinds, stages } = record.tags;
  const fits = [placeFit(parts, work).fit, kindFits(kinds, work), stageFits(stages, work)];
  if (fits.includes(Fit.No)) return Fit.No;
  return fits.includes(Fit.Unsure) ? Fit.Unsure : Fit.Sure;
}

/**
 * The principles for this work, each with how sure that is, and the ones a more specific one hides. For one
 * topic key the most specific scope wins, but only a principle that surely applies hides a broader one: one
 * meant for other work, or that only might apply, leaves the broader rule standing. It ignores kind, so
 * callers drop the kinds they don't want first, or a belief could hide a rule.
 */
export function sortPrinciples<T extends Tagged & { readonly topicKey: string }>(
  principles: readonly T[],
  work: Work,
): {
  readonly kept: readonly { readonly principle: T; readonly fit: Fit }[];
  readonly hidden: readonly { readonly principle: T; readonly by: T }[];
} {
  const fitting = principles
    .map((principle) => ({ principle, fit: fitOf(principle, work) }))
    .filter(({ fit }) => fit !== Fit.No);
  const best = new Map<string, T>();
  for (const { principle: p, fit } of fitting) {
    const held = best.get(p.topicKey);
    if (fit === Fit.Sure && (held === undefined || specificity(p.scope) > specificity(held.scope)))
      best.set(p.topicKey, p);
  }
  const hiderOf = (p: T): T | null => {
    const winner = best.get(p.topicKey);
    return winner !== undefined && specificity(p.scope) < specificity(winner.scope) ? winner : null;
  };
  return {
    kept: fitting.filter(({ principle }) => hiderOf(principle) === null),
    hidden: fitting.flatMap(({ principle }) => {
      const by = hiderOf(principle);
      return by === null ? [] : [{ principle, by }];
    }),
  };
}

/** The principles for this work: the sure ones first, so a caller that keeps only some keeps those. */
export function principlesFor<T extends Tagged & { readonly topicKey: string }>(
  principles: readonly T[],
  work: Work,
): { readonly principle: T; readonly fit: Fit }[] {
  const { kept } = sortPrinciples(principles, work);
  return [...kept.filter((k) => k.fit === Fit.Sure), ...kept.filter((k) => k.fit !== Fit.Sure)];
}

/** Whether a record says where, or for what, it is meant: it goes in before one for everything. */
export const isPlaced = (r: Tagged): boolean => r.scope === KnowledgeScope.Area || hasTags(r.tags);
