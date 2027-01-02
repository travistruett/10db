import type {
  InterviewDraft,
  InterviewId,
  InterviewQuestion,
  InterviewRecordType,
  KnowledgeTags,
} from '@10db/contracts';

/** An answer as it is being given. */
export interface TypedAnswer {
  readonly option: number | null;
  readonly words: string;
}

/** A draft as the builder is leaving it. */
export interface EditedDraft {
  readonly draft: InterviewDraft;
  readonly kept: boolean;
  readonly type: InterviewRecordType;
  readonly text: string;
  readonly tags: KnowledgeTags;
  readonly replacing: boolean;
}

interface EditedReview {
  /** Each question's answer when its drafts were edited: a draft is of the answer it was worded from. */
  readonly answers: readonly InterviewQuestion['answer'][];
  readonly records: readonly EditedDraft[];
}

/**
 * What was typed on an interview and not sent yet, so going back a step, to another question or to another page keeps
 * it. It lasts as long as the window.
 */
const typed = new Map<string, TypedAnswer>();
const reviews = new Map<InterviewId, EditedReview>();

const keyOf = (id: InterviewId, question: number): string => `${id} ${String(question)}`;

export const typedAnswer = (id: InterviewId, question: number): TypedAnswer | undefined =>
  typed.get(keyOf(id, question));

export function keepTyped(id: InterviewId, question: number, answer: TypedAnswer): void {
  typed.set(keyOf(id, question), answer);
}

export function dropTyped(id: InterviewId, question: number): void {
  typed.delete(keyOf(id, question));
}

export function keepReview(
  id: InterviewId,
  questions: readonly InterviewQuestion[],
  records: readonly EditedDraft[],
): void {
  reviews.set(id, { answers: questions.map((q) => q.answer), records });
}

/** The drafts to check: as the builder left those whose answer is still the same, and the rest as they were worded. */
export function reviewOf(
  id: InterviewId,
  questions: readonly InterviewQuestion[],
  drafts: readonly InterviewDraft[],
): EditedDraft[] {
  const held = reviews.get(id);
  const same = (index: number): boolean =>
    JSON.stringify(held?.answers[index]) === JSON.stringify(questions[index]?.answer);
  return questions.flatMap((_, index) =>
    held !== undefined && same(index)
      ? held.records.filter((r) => r.draft.question === index)
      : drafts
          .filter((draft) => draft.question === index)
          .map((draft) => ({
            draft,
            kept: true,
            type: draft.outcome.type,
            text: draft.outcome.text,
            tags: draft.tags,
            replacing: true,
          })),
  );
}

/** Forgets an interview that has ended. */
export function dropInterview(id: InterviewId, questions: readonly InterviewQuestion[]): void {
  reviews.delete(id);
  for (const index of questions.keys()) dropTyped(id, index);
}
