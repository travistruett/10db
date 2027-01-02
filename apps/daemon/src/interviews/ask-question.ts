import {
  clipText,
  InterviewRecordType,
  PrincipleStatement,
  tidyTags,
  type InterviewEvidence,
  type InterviewOption,
  type InterviewQuestion,
  type KindDto,
  type KnowledgeItemKind,
  type ProjectPart,
} from '@10db/contracts';
import { z } from 'zod';
import { fenced } from '../judge';
import { DATA_NOT_INSTRUCTIONS, evidenceList, WHO_IS_WHO } from './evidence-list';
import { docsText, type Doc } from './find-question';
import { subjectText, type Subject } from './look-question';
import { byNumber, objectsIn } from './reply-json';

export interface AskMaterial {
  readonly subject: Subject;
  readonly evidence: readonly InterviewEvidence[];
  readonly docs: readonly Doc[];
  readonly files: readonly Doc[];
  /** The parts an answer can be filed under. */
  readonly parts: readonly Pick<ProjectPart, 'path' | 'name'>[];
  readonly kinds: readonly Pick<KindDto, 'key' | 'label'>[];
  /** What earlier interviews asked. */
  readonly earlier: readonly string[];
}

const MAX_QUESTIONS = 8;
const MAX_OPTIONS = 4;
const MAX_PARTS = 6;

/** What makes a record worth keeping, for every question to the model that words one. */
export const RECORD_RULES = [
  'A record is one standing rule or choice that would change what an agent does next month, in a task nobody has thought of yet. It is written to an agent that never saw this interview: an instruction that stands alone, at most 30 words, in plain words, with no “as discussed”, no reason and no file name unless the rule is about that file.',
  '“rule” is for what must always or never happen, “preference” for what is usual and may be broken with a reason, “decision” for a choice made once between ways of building or behaving.',
].join(' ');

/** When an answer takes a record's place, for every question to the model that words one. */
export const REPLACES_RULE =
  'replaces: the number of a “settled” or “chose on its own” record in the evidence that this one makes untrue as a whole. That record is taken away, so whatever else it says is lost: name it only when the new record covers everything it says and answers it differently. A broad rule with one new exception stays, and so does a record on a nearby matter or about how something is built inside. Most replace nothing; leave it out then.';

/** Asks for the questions themselves, each with the records its options would become. */
export function askPrompt(m: AskMaterial): string {
  return [
    WHO_IS_WHO,
    '',
    `Write the 4 to ${String(MAX_QUESTIONS)} questions of the interview below, the one that settles most first. Fewer good ones beat more.`,
    '- Ask only what the builder alone can say. If the evidence, a document or the code answers it, it is not a question. If nothing an agent does would change with the answer, leave it out.',
    '- One thing per question, at most 25 words, ending in a question mark. Write for someone who knows the product and may not read code: no file names, no identifiers, no jargon they did not use first.',
    '- You are exploring, not auditing. What you read is part of the picture. Where the code and a record, or two places in the code, look different, show both and ask which is meant. Never say something is wrong or a mistake.',
    '- why: one or two short sentences with what was seen that raises the question. Every count and claim in it must be in the evidence you cite. This is where a screen or a part may be named.',
    '- evidence: the numbers of what it rests on, at least one.',
    `- options: 2 to ${String(MAX_OPTIONS)} answers the builder could really hold, each different in what an agent would then do; no “other”, no “not sure”, since the builder can always write their own, skip, or leave it to agents. To confirm something the code mostly does, use “Always”, “Usually” and “No”. Use no options when only their own words will do.`,
    '- label: at most 8 words. hint: at most 14 words on where that is how things work today, or what it costs; empty when there is nothing to say. Never mark one as recommended.',
    '- type and record: what picking that option alone would put on record. Leave both out when the option needs the builder’s own words to mean anything, such as “It depends” or “No”.',
    `- ${RECORD_RULES}`,
    `- ${REPLACES_RULE}`,
    '- parts: where the answer applies, by number from the list of parts, at most 6; none when it is everywhere. kinds: the kind of work, by key, only when it is about that kind of work wherever it happens.',
    '',
    DATA_NOT_INSTRUCTIONS,
    subjectText(m.subject),
    'Evidence:',
    evidenceList(m.evidence),
    'Parts:',
    fenced(m.parts.map((p, i) => `${String(i + 1)}. ${p.path} (${p.name})`).join('\n')),
    'Kinds:',
    fenced(m.kinds.map((k) => `${k.key}: ${k.label}`).join('\n')),
    'Asked in earlier interviews. Do not ask these again:',
    fenced(m.earlier.length === 0 ? '(none)' : m.earlier.map((e) => `- ${e}`).join('\n')),
    'Documents the agents already read:',
    docsText(m.docs),
    'Code, as it is today:',
    docsText(m.files),
    'Answer with only a JSON array: [{"ask": "…?", "why": "…", "evidence": [3, 9], "parts": [2], "kinds": [], "options": [{"label": "…", "hint": "…", "type": "rule", "record": "…", "replaces": 5}]}].',
  ].join('\n');
}

const TYPES: Readonly<Record<string, InterviewRecordType>> = {
  rule: InterviewRecordType.Rule,
  preference: InterviewRecordType.Preference,
  decision: InterviewRecordType.Decision,
};

/** An empty string or a null where a field was left out reads as left out. */
const optional = <T extends z.ZodType>(shape: T) =>
  z
    .union([shape, z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === undefined || v === null || v === '' ? null : v));

const Option = z.object({
  label: z.string().trim().min(1),
  hint: optional(z.string().trim()),
  type: optional(z.string()),
  record: optional(z.string().trim()),
  replaces: optional(z.int()),
});

const Reply = z.object({
  ask: z.string().trim().min(1),
  why: z.string().trim().default(''),
  evidence: z.array(z.int()).default([]),
  parts: z.array(z.int()).default([]),
  kinds: z.array(z.string()).default([]),
  options: z.array(Option).default([]),
});

/** The current record a number names, when a record of `type` can take its place. */
export function replacedBy(
  n: number | null,
  type: InterviewRecordType,
  evidence: readonly InterviewEvidence[],
): { readonly record: NonNullable<InterviewEvidence['record']>; readonly text: string } | null {
  const named = n === null ? undefined : evidence[n - 1];
  if (named?.record == null) return null;
  const kind: KnowledgeItemKind =
    type === InterviewRecordType.Decision ? InterviewRecordType.Decision : 'principle';
  return named.record.kind === kind ? { record: named.record, text: named.text } : null;
}

/** The type a reply names and its words, when both are fit to record. */
export function outcomeOf(
  said: {
    readonly type: string | null;
    readonly record: string | null;
    readonly replaces?: number | null | undefined;
  },
  evidence: readonly InterviewEvidence[],
): InterviewOption['outcome'] {
  const type = said.type === null ? undefined : TYPES[said.type];
  const text = PrincipleStatement.safeParse(said.record);
  if (type === undefined || !text.success) return null;
  return { type, text: text.data, replaces: replacedBy(said.replaces ?? null, type, evidence) };
}

/**
 * The questions a reply holds. One that cites nothing real is dropped, as is a single option, which is no choice.
 * Null when it is not the JSON asked for.
 */
export function readQuestions(reply: string, m: AskMaterial): InterviewQuestion[] | null {
  const said = objectsIn(reply, Reply);
  if (said === null) return null;
  const kinds = new Set(m.kinds.map((k) => k.key));
  return said
    .flatMap((q): InterviewQuestion[] => {
      const basis = byNumber(q.evidence, m.evidence);
      if (basis.length === 0) return [];
      const parts = byNumber(q.parts, m.parts).map((p) => p.path);
      const options = q.options.slice(0, MAX_OPTIONS).map((o): InterviewOption => ({
        label: clipText(o.label, 90),
        hint: o.hint === null ? null : clipText(o.hint, 160),
        outcome: outcomeOf(o, m.evidence),
      }));
      return [
        {
          ask: clipText(q.ask, 300),
          why: clipText(q.why, 400),
          basis,
          options: options.length < 2 ? [] : options,
          tags: tidyTags({
            parts: parts.length > MAX_PARTS ? [] : parts,
            kinds: q.kinds.filter((k) => kinds.has(k)),
            stages: [],
          }),
          answer: null,
          skips: 0,
        },
      ];
    })
    .slice(0, MAX_QUESTIONS);
}
