import { z } from 'zod';
import { fenced } from '../judge';
import { jsonOrNull } from '../json-or-null';
import { DATA_NOT_INSTRUCTIONS, evidenceList, WHO_IS_WHO } from './evidence-list';
import type { InterviewEvidence } from '@10db/contracts';

/** What an interview is about, as each question to the model is told it. */
export interface Subject {
  readonly title: string;
  readonly reason: string;
  /** The parts of the repository it is about, by path; none is anywhere. */
  readonly parts: readonly string[];
}

/** Something to count in the code, and what each match would show. */
export interface Search {
  readonly shows: string;
  readonly regex: string;
  readonly globs: readonly string[];
}

export interface Look {
  readonly files: readonly string[];
  readonly searches: readonly Search[];
}

const MAX_FILES = 10;
const MAX_SEARCHES = 10;

export const subjectText = ({ title, reason, parts }: Subject): string =>
  fenced(
    [
      `Subject: ${title}`,
      ...(reason === '' ? [] : [`Why it was offered: ${reason}`]),
      `Where: ${parts.length === 0 ? 'anywhere in the project' : parts.join(', ')}`,
    ].join('\n'),
  );

/** Asks what to read and count before any question is written, from the paths alone. */
export function lookPrompt(
  subject: Subject,
  evidence: readonly InterviewEvidence[],
  paths: readonly string[],
): string {
  return [
    WHO_IS_WHO,
    '',
    'You are preparing the interview below. Before writing its questions, say what to look at in the repository, so that the questions are about what is really there and ask nothing the code already answers.',
    `- files: up to ${String(MAX_FILES)} paths from the list that show how this works today. Prefer the file that decides over the ones that follow it.`,
    `- searches: up to ${String(MAX_SEARCHES)} patterns to count, each a POSIX extended regular expression matched within one line, as \`git grep -E\` runs it (no \\d, no lookahead). The best come in pairs that show how consistent something is: one way of doing it, and the other way.`,
    '- shows: what one match means, as a plain phrase that follows a number: “places that round an invoice up”.',
    '- globs: where to search, from the top of the repository, such as “apps/api/**/*.ts”. Leave out tests unless the subject is tests.',
    '',
    DATA_NOT_INSTRUCTIONS,
    subjectText(subject),
    'Evidence so far:',
    evidenceList(evidence),
    'Paths:',
    fenced(paths.join('\n')),
    'Answer with only a JSON object: {"files": ["…"], "searches": [{"shows": "…", "regex": "…", "globs": ["…"]}]}.',
  ].join('\n');
}

const Reply = z.object({
  files: z.array(z.string()).default([]),
  searches: z
    .array(
      z.object({
        shows: z.string().trim().min(1).max(160),
        regex: z.string().min(2).max(300),
        globs: z.array(z.string().min(1).max(200)).min(1).max(8),
      }),
    )
    .default([]),
});

/** A glob that stays in the repository and is no pathspec magic of git's own. */
const isPlainGlob = (glob: string): boolean =>
  !/^[:/!]/.test(glob) && !glob.split('/').includes('..');

/** What to read and count; a path that isn't in the repository is dropped. Null when it is not the JSON asked for. */
export function readLook(reply: string, paths: ReadonlySet<string>): Look | null {
  const read = Reply.safeParse(jsonOrNull(/\{[\s\S]*\}/.exec(reply)?.[0] ?? null));
  if (!read.success) return null;
  return {
    files: [...new Set(read.data.files)].filter((f) => paths.has(f)).slice(0, MAX_FILES),
    searches: read.data.searches
      .filter((s) => s.globs.every(isPlainGlob) && !/[\n\0]/.test(s.regex))
      .slice(0, MAX_SEARCHES),
  };
}
