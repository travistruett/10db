import {
  settledBy,
  type InterviewDraft,
  type InterviewEvidence,
  type InterviewQuestion,
} from '@10db/contracts';
import { z } from 'zod';
import { fenced } from '../judge';
import { outcomeOf, RECORD_RULES, REPLACES_RULE } from './ask-question';
import { DATA_NOT_INSTRUCTIONS, evidenceList, WHO_IS_WHO } from './evidence-list';
import { objectsIn } from './reply-json';

/** The most records one answer becomes: more is an essay, not an answer. */
const MAX_PER_ANSWER = 3;

/** The questions answered in the builder's own words, which a model has to read, by their place in the list. */
export const answeredInWords = (questions: readonly InterviewQuestion[]): number[] =>
  questions.flatMap((q, i) => (q.answer?.kind === 'said' && q.answer.words !== '' ? [i] : []));

/** What the answers that only picked an option become: the record that option held. */
export const draftsOfPicks = (questions: readonly InterviewQuestion[]): InterviewDraft[] =>
  questions.flatMap((q, question): InterviewDraft[] => {
    const outcome = settledBy(q);
    return outcome === null ? [] : [{ question, outcome, tags: q.tags }];
  });

/** The records the questions rest on, which an answer could replace. */
const recordsOf = (questions: readonly InterviewQuestion[]): InterviewEvidence[] => {
  const seen = new Map(
    questions
      .flatMap((q) => q.basis)
      .flatMap((e) => (e.record === null ? [] : [[e.record.id, e] as const])),
  );
  return [...seen.values()];
};

/** Asks what the answers in the builder's own words put on record. */
export function draftPrompt(questions: readonly InterviewQuestion[]): string {
  const answers = answeredInWords(questions).flatMap((i) => {
    const q = questions[i];
    if (q?.answer?.kind !== 'said') return [];
    const picked = q.answer.option === null ? undefined : q.options[q.answer.option];
    return [
      [
        `${String(i + 1)}. Asked: ${q.ask}`,
        ...(picked === undefined
          ? []
          : [
              `   Picked: ${picked.label}`,
              ...(picked.outcome === null
                ? []
                : [`   Which alone would record: ${picked.outcome.text}`]),
            ]),
        `   In their words: ${q.answer.words.replace(/\s+/g, ' ')}`,
      ].join('\n'),
    ];
  });
  return [
    WHO_IS_WHO,
    '',
    'The builder answered the questions below in their own words. Word what each answer puts on record.',
    `- ${RECORD_RULES}`,
    '- Say what they said, no more: keep their exceptions and conditions, and add none. “Never” and “always” make a rule; “usually” and “I like” make a preference.',
    `- An answer may hold up to ${String(MAX_PER_ANSWER)} records when it says separate things, and none when it says nothing an agent could act on. Leave out of the array an answer that holds none.`,
    '- Where they picked an option and added to it, the record is that option as their words change it.',
    `- ${REPLACES_RULE}`,
    '',
    DATA_NOT_INSTRUCTIONS,
    'Records there are now:',
    evidenceList(recordsOf(questions)),
    'Answers:',
    fenced(answers.join('\n\n')),
    'Answer with only a JSON array, one object per record: [{"n": 2, "type": "rule", "record": "…", "replaces": 4}]. n is the number of the answer.',
  ].join('\n');
}

const Reply = z.object({
  n: z.int(),
  type: z.string(),
  record: z.string(),
  replaces: z.int().nullish(),
});

/** The drafts a reply holds, for the answers it was asked about only. Null when it is not the JSON asked for. */
export function readDrafts(
  reply: string,
  questions: readonly InterviewQuestion[],
): InterviewDraft[] | null {
  const said = objectsIn(reply, Reply);
  if (said === null) return null;
  const inWords = new Set(answeredInWords(questions));
  const records = recordsOf(questions);
  const held = new Map<number, number>();
  return said.flatMap((d): InterviewDraft[] => {
    const question = d.n - 1;
    const asked = questions[question];
    const outcome = outcomeOf(d, records);
    const count = held.get(question) ?? 0;
    if (asked === undefined || !inWords.has(question) || outcome === null) return [];
    if (count >= MAX_PER_ANSWER) return [];
    held.set(question, count + 1);
    return [{ question, outcome, tags: asked.tags }];
  });
}
