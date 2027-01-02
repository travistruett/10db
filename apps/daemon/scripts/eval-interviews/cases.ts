import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  BasisKind,
  InterviewRecordType,
  KnowledgeItemKind,
  mintId,
  NO_TAGS,
  type InterviewEvidence,
  type InterviewQuestion,
  type ProjectPart,
} from '@10db/contracts';
import { z } from 'zod';
import { evidenceToAsk, evidenceToSearch } from '../../src/interviews';

export const Step = { Find: 'find', Ask: 'ask', Draft: 'draft' } as const;
export type Step = (typeof Step)[keyof typeof Step];

export const EVALS_DIR = resolve(import.meta.dirname, '../../evals');

/** A piece of evidence: its kind, its words and, for something on record, what it is recorded as. */
const Evidence = z.record(
  z.string(),
  z.union([
    z.tuple([z.enum(BasisKind), z.string()]),
    z.tuple([z.enum(BasisKind), z.string(), z.enum(KnowledgeItemKind)]),
  ]),
);
const Files = z.record(z.string(), z.string());
const Keys = z.array(z.string());
/** Regular expressions, matched without regard to capitals. */
const Patterns = z.array(z.string());

/** One open matter: what a subject or a question about it says, and the evidence it rests on. */
const Gap = z.strictObject({ about: z.string(), rests: Keys.default([]) });

const FindCase = z.strictObject({
  id: z.string(),
  projectName: z.string(),
  parts: z.array(z.string()),
  evidence: Evidence,
  docs: Files,
  earlier: z.array(z.string()),
  expect: z.strictObject({
    /** The fewest subjects it should come back with. */
    offers: z.int().min(0),
    /** Each is one planted gap: some subject has to be about it and rest on two of its pieces, or on the only one. */
    finds: z.array(Gap),
    /** Settled matters and passing incidents: no subject may rest mostly on these. */
    notMostly: Keys,
    neverTitled: Patterns,
  }),
});
export type FindCase = z.infer<typeof FindCase>;

const AskCase = z.strictObject({
  id: z.string(),
  subject: z.strictObject({ title: z.string(), reason: z.string(), parts: z.array(z.string()) }),
  parts: z.array(z.string()),
  evidence: Evidence,
  docs: Files,
  files: Files,
  earlier: z.array(z.string()),
  expect: z.strictObject({
    /** Each is one open matter: some question has to be about it and rest on one of its pieces. */
    raises: z.array(Gap),
    /** Matters the evidence, a document or the code already answers. */
    neverAsks: Patterns,
    mayReplace: Keys,
  }),
});
export type AskCase = z.infer<typeof AskCase>;

const RecordName = z.enum(['rule', 'preference', 'decision']);

const DraftCase = z.strictObject({
  id: z.string(),
  evidence: Evidence,
  answers: z.array(
    z.strictObject({
      id: z.string(),
      ask: z.string(),
      basis: Keys.default([]),
      options: z
        .array(z.strictObject({ label: z.string(), type: RecordName, record: z.string() }))
        .default([]),
      option: z.int().nullable().default(null),
      words: z.string(),
      expect: z.strictObject({
        /** The fewest and the most records it may become. */
        records: z.tuple([z.int(), z.int()]),
        /** What the records have to keep of the answer. */
        says: Patterns.default([]),
        type: RecordName.optional(),
        /** The record it takes the place of; none for every other answer. */
        replaces: z.string().optional(),
      }),
    }),
  ),
});
export type DraftCase = z.infer<typeof DraftCase>;

const read = <T>(step: Step, shape: z.ZodType<T>): T[] =>
  z
    .array(shape)
    .parse(JSON.parse(readFileSync(join(EVALS_DIR, 'interviews', `${step}.json`), 'utf8')));

export const findCases = (): FindCase[] => read(Step.Find, FindCase);
export const askCases = (): AskCase[] => read(Step.Ask, AskCase);
export const draftCases = (): DraftCase[] => read(Step.Draft, DraftCase);

/** The evidence as an interview holds it, and the piece each key names. */
export function evidenceOf(said: z.infer<typeof Evidence>): Map<string, InterviewEvidence> {
  return new Map(
    Object.entries(said).map(([key, [kind, text, recorded]]) => [
      key,
      {
        kind,
        text,
        record:
          recorded === undefined
            ? null
            : recorded === KnowledgeItemKind.Decision
              ? { kind: recorded, id: mintId('Decision') }
              : { kind: recorded, id: mintId('Principle') },
      },
    ]),
  );
}

export const docsOf = (files: Readonly<Record<string, string>>) =>
  Object.entries(files).map(([path, text]) => ({ path, text }));

export const partsOf = (paths: readonly string[]): Pick<ProjectPart, 'path' | 'name'>[] =>
  paths.map((path) => ({ path, name: path.split('/').at(-1) ?? path }));

export const findMaterial = (c: FindCase, evidence: ReadonlyMap<string, InterviewEvidence>) => ({
  projectName: c.projectName,
  evidence: evidenceToSearch([...evidence.values()]),
  docs: docsOf(c.docs),
  parts: partsOf(c.parts),
  earlier: c.earlier,
});

export const askMaterial = (c: AskCase, evidence: ReadonlyMap<string, InterviewEvidence>) => ({
  subject: c.subject,
  evidence: evidenceToAsk([...evidence.values()], docsOf(c.docs)),
  docs: docsOf(c.docs),
  files: docsOf(c.files),
  parts: partsOf(c.parts),
  kinds: [
    { key: 'ui', label: 'UI' },
    { key: 'security', label: 'Security' },
  ],
  earlier: c.earlier,
});

export const RECORD_TYPES = {
  rule: InterviewRecordType.Rule,
  preference: InterviewRecordType.Preference,
  decision: InterviewRecordType.Decision,
} as const;

/** The interview a draft case was, each question with its answer. */
export const answeredQuestions = (
  c: DraftCase,
  evidence: ReadonlyMap<string, InterviewEvidence>,
): InterviewQuestion[] =>
  c.answers.map((a) => ({
    ask: a.ask,
    why: '',
    basis: a.basis.flatMap((key) => evidence.get(key) ?? []),
    options: a.options.map(({ label, type, record }) => ({
      label,
      hint: null,
      outcome: { type: RECORD_TYPES[type], text: record, replaces: null },
    })),
    tags: NO_TAGS,
    answer: { kind: 'said', option: a.option, words: a.words },
    skips: 0,
  }));
