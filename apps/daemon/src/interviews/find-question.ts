import { clipText, BasisKind, type InterviewEvidence, type ProjectPart } from '@10db/contracts';
import { z } from 'zod';
import { fenced } from '../judge';
import { DATA_NOT_INSTRUCTIONS, evidenceList, WHO_IS_WHO } from './evidence-list';
import { byNumber, objectsIn } from './reply-json';

/** A subject worth a few minutes of the builder's time. */
export interface Offer {
  readonly title: string;
  readonly reason: string;
  readonly parts: readonly string[];
  readonly basis: readonly InterviewEvidence[];
}

/** A document of the repository, by its path, with as much of it as is read. */
export interface Doc {
  readonly path: string;
  readonly text: string;
}

export interface FindMaterial {
  readonly projectName: string;
  readonly evidence: readonly InterviewEvidence[];
  readonly docs: readonly Doc[];
  readonly parts: readonly Pick<ProjectPart, 'path' | 'name'>[];
  /** The subjects and questions of earlier interviews, whatever became of them. */
  readonly earlier: readonly string[];
}

const MAX_OFFERS = 5;
const MAX_PARTS = 6;
const TITLE_MAX = 60;
const REASON_MAX = 240;

export const docsText = (docs: readonly Doc[]): string =>
  docs.length === 0
    ? fenced('(none)')
    : docs.map(({ path, text }) => `${path}:\n${fenced(text)}`).join('\n');

/** Asks which interviews would save the agents the most guessing. */
export function findPrompt(m: FindMaterial): string {
  return [
    WHO_IS_WHO,
    '',
    `Propose up to ${String(MAX_OFFERS)} interviews for the project below, the most useful first. One that matters beats five that fill a list.`,
    '- One subject each, small enough to settle in 4 to 8 questions. “Who can see and record what” is a subject; “Permissions” is a topic and “Backend” is a place.',
    '- Look for what only the builder can say: what the product should do, who it is for, what matters more than what, how they want it built. Leave out anything the repository or a record already answers.',
    '- The best sign is agents asking, or quietly choosing, several versions of one question. Name the one rule underneath them. Next best is a busy part with little or nothing recorded about it.',
    '- What the builder settled stays settled. Use it to know them and to leave those matters alone, never as the reason for a subject.',
    '- Passing incidents are not subjects: a broken build, a missing login, one task’s files, a tool that failed, how agents hand work to each other.',
    '- Cite the evidence by its number. Never state a count, a date or a fact that is not in it.',
    '- Evidence marked “not about this project” is a last resort, for a project with little else.',
    '- parts: where in the repository it applies, by number from the list of parts, at most 6; none when it is everywhere.',
    '- title: 3 to 7 words in Title Case, plain enough for someone who does not read code.',
    '- reason: one sentence, at most 25 words, telling the builder what was seen that makes this worth their time. Speak to them as “you”. No evidence numbers in it, no file names, no praise.',
    '',
    DATA_NOT_INSTRUCTIONS,
    `Project: ${clipText(m.projectName, 80)}`,
    'Evidence:',
    evidenceList(m.evidence),
    'Parts:',
    fenced(m.parts.map((p, i) => `${String(i + 1)}. ${p.path} (${p.name})`).join('\n')),
    'Documents the agents already read:',
    docsText(m.docs),
    'Interviews already offered or held. Do not offer these again in other words:',
    fenced(m.earlier.length === 0 ? '(none)' : m.earlier.map((e) => `- ${e}`).join('\n')),
    'Answer with only a JSON array: [{"title": "…", "reason": "…", "parts": [4], "evidence": [1, 7, 12]}].',
  ].join('\n');
}

const Reply = z.object({
  title: z.string().trim().min(1),
  reason: z.string().trim().min(1),
  parts: z.array(z.int()).default([]),
  evidence: z.array(z.int()).default([]),
});

/**
 * The interviews a reply offers that cite something still open in this project, or what most projects settle when
 * nothing here is. What the builder already settled is no reason for one. Null when it is not the JSON asked for.
 */
export function readOffers(reply: string, m: FindMaterial): Offer[] | null {
  const said = objectsIn(reply, Reply);
  if (said === null) return null;
  const open = (e: InterviewEvidence): boolean =>
    e.kind !== BasisKind.Usual && e.kind !== BasisKind.Said;
  const counts = m.evidence.some(open)
    ? open
    : (e: InterviewEvidence): boolean => e.kind === BasisKind.Usual;
  return said
    .flatMap((offer): Offer[] => {
      const basis = byNumber(offer.evidence, m.evidence);
      if (!basis.some(counts)) return [];
      const parts = byNumber(offer.parts, m.parts).map((p) => p.path);
      return [
        {
          title: clipText(offer.title, TITLE_MAX),
          reason: clipText(offer.reason, REASON_MAX),
          // More parts than this is about the project, not some of it.
          parts: parts.length > MAX_PARTS ? [] : parts,
          basis,
        },
      ];
    })
    .slice(0, MAX_OFFERS);
}
