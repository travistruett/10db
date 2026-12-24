import {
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

/**
 * Whether the work is in one of `parts`. Only written work can be outside them all: a task's areas are
 * where it starts, and a session may claim another file later, when its briefing is long read.
 */
function whereFits(parts: readonly string[], work: Work): Fit {
  if (parts.length === 0) return Fit.Sure;
  if (work.places.some((place) => parts.some((part) => isWithin(place, part)))) return Fit.Sure;
  if (!work.settled) return parts.some((part) => names(work.text, part)) ? Fit.Sure : Fit.Unsure;
  // A commit can name a folder, which may or may not reach the part inside it.
  return work.places.some((place) => parts.some((part) => isWithin(part, place)))
    ? Fit.Unsure
    : Fit.No;
}

/** A kind the task was not given is never a no: the kinds are a judge's guess, and a task can have more. */
const kindFits = (kinds: readonly string[], work: Work): Fit =>
  kinds.length === 0 || kinds.some((k) => work.kinds.includes(k)) ? Fit.Sure : Fit.Unsure;

function stageFits(stages: readonly WorkStage[], work: Work): Fit {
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
  const fits = [whereFits(parts, work), kindFits(kinds, work), stageFits(stages, work)];
  if (fits.includes(Fit.No)) return Fit.No;
  return fits.includes(Fit.Unsure) ? Fit.Unsure : Fit.Sure;
}

/**
 * The principles for this work, each with how sure that is: the sure ones first, so a caller that keeps only
 * some keeps those, and otherwise in the order given. For one topic key the
 * most specific scope wins, but only a principle that surely applies hides a broader one: one meant for
 * other work, or that only might apply, leaves the broader rule standing. It ignores kind, so callers
 * drop the kinds they don't want first, or a belief could hide a rule.
 */
export function principlesFor<T extends Tagged & { readonly topicKey: string }>(
  principles: readonly T[],
  work: Work,
): { readonly principle: T; readonly fit: Fit }[] {
  const fitting = principles
    .map((principle) => ({ principle, fit: fitOf(principle, work) }))
    .filter(({ fit }) => fit !== Fit.No);
  const best = new Map<string, number>();
  for (const { principle: p, fit } of fitting)
    if (fit === Fit.Sure)
      best.set(p.topicKey, Math.max(best.get(p.topicKey) ?? 0, specificity(p.scope)));
  const kept = fitting.filter(
    ({ principle: p }) => specificity(p.scope) >= (best.get(p.topicKey) ?? 0),
  );
  return [...kept.filter((k) => k.fit === Fit.Sure), ...kept.filter((k) => k.fit !== Fit.Sure)];
}

/** Whether a record says where, or for what, it is meant: it goes in before one for everything. */
export const isPlaced = (r: Tagged): boolean =>
  r.scope === KnowledgeScope.Area ||
  r.tags.parts.length + r.tags.kinds.length + r.tags.stages.length > 0;
