import { z } from 'zod';
import { DecisionId, InterviewId, PrincipleId, ProjectId } from './ids';
import { PrincipleStatement } from './knowledge';
import { KnowledgeItemKind } from './knowledge-api';
import { KnowledgeTags, PartPath } from './knowledge-tags';
import { PrincipleKind } from './states';

// A short interview about one subject: 10db reads what was said, asked and built, asks the builder what none of it
// says, and turns the answers into principles and decisions that already say where they apply.

/** Where an interview stands. A dismissed one is kept so that its subject isn't offered again. */
export const InterviewState = {
  Proposed: 'proposed',
  Open: 'open',
  Done: 'done',
  Dismissed: 'dismissed',
} as const;
export type InterviewState = (typeof InterviewState)[keyof typeof InterviewState];

/** The tool a record names as its source when it came of an interview; its session is the interview. */
export const INTERVIEW_VIA = 'interview';

/** What an interview was made from: what the builder said, what agents asked or chose, and what the repository shows. */
export const BasisKind = {
  Said: 'said',
  Asked: 'asked',
  Chosen: 'chosen',
  Code: 'code',
  Docs: 'docs',
  Busy: 'busy',
  /** Something most projects settle, for one with little else to go on. */
  Usual: 'usual',
} as const;
export type BasisKind = (typeof BasisKind)[keyof typeof BasisKind];

/** A current record, by its id. */
export const KnowledgeRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal(KnowledgeItemKind.Decision), id: DecisionId }),
  z.object({ kind: z.literal(KnowledgeItemKind.Principle), id: PrincipleId }),
]);
export type KnowledgeRef = z.infer<typeof KnowledgeRef>;

export const InterviewEvidence = z.object({
  kind: z.enum(BasisKind),
  text: z.string(),
  /** The record it is, for something said or chosen. */
  record: KnowledgeRef.nullable(),
});
export type InterviewEvidence = z.infer<typeof InterviewEvidence>;

/** What an answer becomes: a principle of a kind agents follow, or a decision. */
export const InterviewRecordType = {
  Rule: PrincipleKind.Policy,
  Preference: PrincipleKind.Heuristic,
  Decision: KnowledgeItemKind.Decision,
} as const;
export type InterviewRecordType = (typeof InterviewRecordType)[keyof typeof InterviewRecordType];

/** A record an answer would make: a principle's statement, or what a decision chose. */
export const InterviewOutcome = z.object({
  type: z.enum(InterviewRecordType),
  text: PrincipleStatement,
  /** The current record that stops being true, and its words. */
  replaces: z.object({ record: KnowledgeRef, text: z.string() }).nullable(),
});
export type InterviewOutcome = z.infer<typeof InterviewOutcome>;

export const InterviewOption = z.object({
  label: z.string(),
  hint: z.string().nullable(),
  /** What picking it alone settles; null when it takes the builder's own words to settle anything. */
  outcome: InterviewOutcome.nullable(),
});
export type InterviewOption = z.infer<typeof InterviewOption>;

export const INTERVIEW_WORDS_MAX = 2000;

/** An answer: an option, the builder's own words or both, or that agents may decide, which is never asked again. */
export const InterviewAnswer = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('said'),
      option: z.int().nonnegative().nullable(),
      words: z.string().trim().max(INTERVIEW_WORDS_MAX),
    })
    .refine((a) => a.option !== null || a.words !== '', 'Pick an option or write an answer'),
  z.strictObject({ kind: z.literal('agents_decide') }),
]);
export type InterviewAnswer = z.infer<typeof InterviewAnswer>;

export const InterviewQuestion = z.object({
  ask: z.string(),
  /** Why it is worth asking, from what 10db read. */
  why: z.string(),
  basis: z.array(InterviewEvidence),
  options: z.array(InterviewOption),
  tags: KnowledgeTags,
  answer: InterviewAnswer.nullable(),
  /** How often it was skipped: a first skip moves it to the end, a second leaves it unanswered. */
  skips: z.int().nonnegative(),
});
export type InterviewQuestion = z.infer<typeof InterviewQuestion>;

/** A skip moves a question to the end once; after that it is left. */
export const INTERVIEW_SKIPS_MAX = 2;

/** The place in the list of the question to ask now; null once each is answered or left. */
export function nextQuestion(
  questions: readonly Pick<InterviewQuestion, 'answer' | 'skips'>[],
): number | null {
  const waiting = questions.flatMap(({ answer, skips }, index) =>
    answer === null && skips < INTERVIEW_SKIPS_MAX ? [{ index, skips }] : [],
  );
  return waiting.toSorted((a, b) => a.skips - b.skips || a.index - b.index)[0]?.index ?? null;
}

/** A record an interview would save, for the builder to check first. */
export const InterviewDraft = z.object({
  /** The place of the question it answers. */
  question: z.int().nonnegative(),
  outcome: InterviewOutcome,
  tags: KnowledgeTags,
});
export type InterviewDraft = z.infer<typeof InterviewDraft>;

/** What picking an option with nothing added settles; null when the answer needs more than that. */
export function settledBy(question: InterviewQuestion): InterviewOutcome | null {
  const { answer } = question;
  if (answer?.kind !== 'said' || answer.option === null || answer.words !== '') return null;
  return question.options[answer.option]?.outcome ?? null;
}

export const InterviewDto = z.object({
  id: InterviewId,
  projectId: ProjectId,
  state: z.enum(InterviewState),
  title: z.string(),
  /** Why it is worth the builder's time. */
  reason: z.string(),
  parts: z.array(PartPath),
  basis: z.array(InterviewEvidence),
  /** Null until it has been started and its questions are written. */
  questions: z.array(InterviewQuestion).nullable(),
  /** What the answers would become; null until the builder has answered and asked to see them. */
  drafts: z.array(InterviewDraft).nullable(),
  /** How many records it saved. */
  saved: z.int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** What a model is doing for it now: writing its questions, or wording its answers. */
  busy: z.enum(['questions', 'drafts']).nullable(),
  /** Why the last of those came to nothing, in words. */
  problem: z.string().nullable(),
});
export type InterviewDto = z.infer<typeof InterviewDto>;

/** `GET /projects/:projectId/interviews`: a project's interviews, newest first, without the dismissed ones. */
export const InterviewsDto = z.object({
  interviews: z.array(InterviewDto),
  /** Whether the project is being read for subjects now. */
  finding: z.boolean(),
  /** Why the last read offered none, in words. */
  problem: z.string().nullable(),
});
export type InterviewsDto = z.infer<typeof InterviewsDto>;

/** `POST /projects/:projectId/interviews`: an interview on a subject of the builder's own, started at once. */
export const InterviewCreate = z
  .strictObject({
    about: z.string().trim().max(300).default('').describe('What to ask about, in a few words.'),
    parts: z
      .array(PartPath)
      .max(6)
      .default([])
      .describe('Folders or files of the repository to ask about.'),
  })
  .refine((c) => c.about !== '' || c.parts.length > 0, 'Say what to ask about, or choose a part');
export type InterviewCreate = z.output<typeof InterviewCreate>;

/** `POST /interviews/:id/answer`: an answer to one question, or a skip. Answering again replaces the answer. */
export const InterviewReply = z.strictObject({
  question: z.int().nonnegative(),
  answer: InterviewAnswer.or(z.strictObject({ kind: z.literal('skip') })),
});
export type InterviewReply = z.infer<typeof InterviewReply>;

/** `POST /interviews/:id/save`: the drafts the builder kept, as they left them. */
export const InterviewSave = z.strictObject({
  records: z
    .array(
      z.strictObject({
        question: z.int().nonnegative(),
        type: z.enum(InterviewRecordType),
        text: PrincipleStatement,
        tags: KnowledgeTags,
        replaces: KnowledgeRef.nullable().default(null),
      }),
    )
    .max(40),
});
export type InterviewSave = z.output<typeof InterviewSave>;
