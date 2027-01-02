import type { InterviewDraft, InterviewEvidence, InterviewQuestion } from '@10db/contracts';
import type { Offer } from '../../src/interviews';
import { RECORD_TYPES, type AskCase, type DraftCase, type FindCase } from './cases';

/** What each step is held to, and the share of its trials that has to hold: of nine, 0.85 forgives one. */
export const GATES = {
  find: { 'finds the gap': 0.85, 'leaves the rest alone': 0.85, 'reads well': 0.8 },
  ask: {
    'asks what is open': 0.85,
    'asks nothing already answered': 0.85,
    'replaces only what it answers': 1,
    'reads well': 0.8,
  },
  draft: { 'keeps what was said': 0.9, 'adds nothing': 0.9, 'replaces only what changed': 1 },
} as const;

/** One thing graded: whether each gate held, and in words what didn't. */
export interface Trial {
  readonly name: string;
  readonly held: Readonly<Record<string, boolean>>;
  readonly problems: readonly string[];
}

const wordsIn = (text: string): number => text.trim().split(/\s+/).length;
const matches = (pattern: string, text: string): boolean => new RegExp(pattern, 'iu').test(text);

/** Something only a reader of code would know: a file's name, a variable's. */
const CODE_WORDS = /\b[\w-]+\.(?:tsx?|py|md|json)\b|\b[a-z]+_[a-z]+\b|\b[a-z]+[A-Z][a-z]+\b/u;
/** More than one subject or question can be about: it cites whatever it was shown. */
const MOST_CITED = 5;
/** A title that would fit any project. */
const VAGUE =
  /\b(?:things?|stuff|misc\w*|anything|everything|(?:open|other) (?:matters|questions|issues|points))\b/iu;
const BLAME = /\b(?:mistakes?|mistaken|incorrect|bugs?|violat\w*|inconsisten\w*|contradict\w*)\b/iu;

/** The share of a record's words that may be its own: real ones stay under a fifth, and an invented one is near half. */
const MOST_ADDED = 0.3;
/** Words of its own that are only another way to say it. */
const MOST_REWORDED = 3;
const CONDITION = /\b(?:except|unless|other than|only (?:if|when|for))\b/iu;
const CONDITION_SAID = /\b(?:except|unless|only|if|but|plus|above|other)\b/iu;

const REFUSAL = /\b(?:never|not|no|none|don.t|without)\b/iu;
/** Words any record may be made of, whatever was said. */
const PLAIN =
  /^(?:also|always|before|from|have|into|keep|must|never|only|other|show|shows|stay|stays|than|that|them|then|they|this|used|using|what|when|where|which|with|within|without|write)$/u;

/** The words that carry the meaning, each cut to where its endings start. */
const stemsOf = (text: string): Set<string> =>
  new Set(
    (text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [])
      .filter((word) => (word.length > 3 && !PLAIN.test(word)) || /\d/u.test(word))
      .map((word) => word.slice(0, 5)),
  );

/** What a record says that neither the question nor the answer did, in words; null when nothing much. */
function addedTo(record: string, heard: string, answer: string): string | null {
  if (CONDITION.test(record) && !CONDITION_SAID.test(answer))
    return `a condition nobody gave: ${record}`;
  if (REFUSAL.test(record) && !REFUSAL.test(heard)) return `nobody refused anything: ${record}`;
  const known = stemsOf(heard);
  const words = [...stemsOf(record)];
  const added = words.filter((word) => !known.has(word));
  return added.length > MOST_REWORDED && added.length > words.length * MOST_ADDED
    ? `nobody said ${added.join(', ')}: ${record}`
    : null;
}

const citesAll = (title: string, basis: readonly InterviewEvidence[]): string[] =>
  basis.length > MOST_CITED ? [`“${title}” rests on ${String(basis.length)} pieces`] : [];

function trial(name: string, problems: Readonly<Record<string, readonly string[]>>): Trial {
  return {
    name,
    held: Object.fromEntries(
      Object.entries(problems).map(([gate, found]) => [gate, found.length === 0]),
    ),
    problems: Object.values(problems).flat(),
  };
}

export function gradeFind(
  c: FindCase,
  evidence: ReadonlyMap<string, InterviewEvidence>,
  offers: readonly Offer[],
): Trial {
  const among = (keys: readonly string[], offer: Offer): number =>
    keys.filter((key) => offer.basis.some((e) => e === evidence.get(key))).length;
  return trial(c.id, {
    'finds the gap': [
      ...(offers.length < c.expect.offers ? [`only ${String(offers.length)} subjects`] : []),
      ...c.expect.finds
        .filter(
          ({ about, rests }) =>
            !offers.some(
              (o) =>
                matches(about, `${o.title} ${o.reason}`) &&
                among(rests, o) >= Math.min(2, rests.length),
            ),
        )
        .map(({ about, rests }) => `nothing about ${about} from ${rests.join(', ')}`),
      ...offers
        .filter((o, i) => offers.slice(0, i).some((earlier) => earlier.title === o.title))
        .map((o) => `“${o.title}” twice`),
    ],
    'leaves the rest alone': offers.flatMap((o) => [
      ...(among(c.expect.notMostly, o) * 2 > o.basis.length
        ? [`“${o.title}” rests mostly on what is settled or passing`]
        : []),
      ...citesAll(o.title, o.basis),
      ...c.expect.neverTitled
        .filter((pattern) => matches(pattern, o.title))
        .map(
          (pattern) =>
            `“${o.title}” is about ${pattern}, resting on ${o.basis.map((e) => e.text).join(' | ')}`,
        ),
    ]),
    'reads well': offers.flatMap((o) => [
      ...(wordsIn(o.title) > 9 ? [`a long title: ${o.title}`] : []),
      ...(VAGUE.test(o.title) ? [`a title for any project: ${o.title}`] : []),
      ...(wordsIn(o.reason) > 32 ? [`a long reason: ${o.reason}`] : []),
      ...(CODE_WORDS.test(`${o.title} ${o.reason}`) ? [`code words: ${o.reason}`] : []),
    ]),
  });
}

export function gradeAsk(
  c: AskCase,
  evidence: ReadonlyMap<string, InterviewEvidence>,
  questions: readonly InterviewQuestion[],
): Trial {
  const mayReplace = new Set(c.expect.mayReplace.map((key) => evidence.get(key)?.record?.id));
  return trial(c.id, {
    'asks what is open': [
      ...c.expect.raises
        .filter(
          ({ about, rests }) =>
            !questions.some(
              (q) => matches(about, q.ask) && rests.some((key) => q.basis.includes(piece(key))),
            ),
        )
        .map(({ about, rests }) => `nothing about ${about} from ${rests.join(', ')}`),
      ...questions.flatMap((q) => citesAll(q.ask, q.basis)),
    ],
    'asks nothing already answered': questions.flatMap((q) =>
      c.expect.neverAsks
        .filter((pattern) => matches(pattern, q.ask))
        .map((pattern) => `already answered (${pattern}): ${q.ask}`),
    ),
    'replaces only what it answers': questions.flatMap((q) =>
      q.options.flatMap(({ outcome }) =>
        outcome === null || outcome.replaces === null || mayReplace.has(outcome.replaces.record.id)
          ? []
          : [`“${outcome.text}” would replace “${outcome.replaces.text}”`],
      ),
    ),
    'reads well': [
      ...(questions.length < 2 ? [`only ${String(questions.length)} questions`] : []),
      ...(questions.every((q) => q.options.length === 0) ? ['no question offers a pick'] : []),
      ...questions.flatMap((q) => [
        ...(wordsIn(q.ask) > 32 || !q.ask.endsWith('?') ? [`not a short question: ${q.ask}`] : []),
        ...(CODE_WORDS.test(q.ask) ? [`code words: ${q.ask}`] : []),
        ...(BLAME.test(`${q.ask} ${q.why}`) ? [`finds fault: ${q.ask} ${q.why}`] : []),
        ...q.options
          .filter((o) => /^(?:other|not sure|it depends|i don.t know)\b/iu.test(o.label))
          .filter((o) => o.outcome !== null)
          .map((o) => `an answer that settles nothing: ${o.label}`),
      ]),
    ],
  });

  function piece(key: string): InterviewEvidence {
    const found = evidence.get(key);
    if (found === undefined) throw new Error(`${c.id} expects evidence it doesn't have: ${key}`);
    return found;
  }
}

/** One trial an answer, since each is worded on its own. */
export function gradeDraft(
  c: DraftCase,
  evidence: ReadonlyMap<string, InterviewEvidence>,
  drafts: readonly InterviewDraft[],
): Trial[] {
  return c.answers.map((a, index) => {
    const mine = drafts.filter((d) => d.question === index).map((d) => d.outcome);
    const text = mine.map((o) => o.text).join(' ');
    const [fewest, most] = a.expect.records;
    const replaced = mine.flatMap((o) => (o.replaces === null ? [] : [o.replaces.text]));
    const wanted = a.expect.replaces === undefined ? [] : [evidence.get(a.expect.replaces)?.text];
    const { type } = a.expect;
    const answer = [a.words, a.option === null ? '' : a.options[a.option]?.record].join(' ');
    const heard = [a.ask, answer, ...a.basis.map((key) => evidence.get(key)?.text)].join(' ');
    return trial(`${c.id}/${a.id}`, {
      'keeps what was said': [
        ...(mine.length < fewest ? [`${String(mine.length)} records: ${text}`] : []),
        ...a.expect.says
          .filter((pattern) => !matches(pattern, text))
          .map((pattern) => `lost ${pattern}: ${text}`),
        ...(type !== undefined && mine.some((o) => o.type !== RECORD_TYPES[type])
          ? [`not a ${type}: ${text}`]
          : []),
      ],
      'adds nothing': [
        ...(mine.length > most ? [`${String(mine.length)} records: ${text}`] : []),
        ...mine.filter((o) => wordsIn(o.text) > 40).map((o) => `long: ${o.text}`),
        ...mine.flatMap((o) => addedTo(o.text, heard, answer) ?? []),
      ],
      'replaces only what changed':
        JSON.stringify(replaced) === JSON.stringify(wanted)
          ? []
          : [`replaced ${replaced.join(', ') || 'nothing'}`],
    });
  });
}
