import {
  clipText,
  Effort,
  InterviewState,
  ModelTier,
  type InterviewDraft,
  type InterviewEvidence,
  type InterviewQuestion,
  type ProjectId,
} from '@10db/contracts';
import { getProject, listInterviews, listKinds, type DbReader } from '@10db/db';
import { taggedRecords } from '../knowledge';
import type { Logger } from '../log';
import { CompletionError } from '../sessions';
import { askPrompt, readQuestions } from './ask-question';
import { answeredInWords, draftPrompt, draftsOfPicks, readDrafts } from './draft-question';
import {
  busyEvidence,
  evidenceToAsk,
  evidenceToSearch,
  recordedEvidence,
  stillTrue,
} from './evidence';
import { findPrompt, readOffers, type Offer } from './find-question';
import { lookPrompt, readLook, type Look, type Subject } from './look-question';
import {
  countInCode,
  readDocs,
  readFiles,
  readRepository,
  tellingPaths,
  type Repository,
  type RepositoryGit,
} from './repository';

/** A question ready to be put to the project's own account, or why that account can't take one. */
export type ModelQuestion =
  | {
      readonly kind: 'ready';
      readonly ask: (
        prompt: string,
        opts: { readonly signal?: AbortSignal; readonly timeoutMs: number },
      ) => Promise<string>;
    }
  | { readonly kind: 'declined'; readonly reason: 'no_account' | 'failed' };

export interface ReadingDeps {
  readonly db: DbReader;
  readonly git: RepositoryGit;
  /** Prepares a question on the account the project runs on, whichever kind it is. */
  readonly question: (
    projectId: ProjectId,
    at: { readonly tier: ModelTier; readonly effort: Effort },
  ) => ModelQuestion;
  readonly log: Logger;
}

/** What went wrong, in words for the builder. */
export class InterviewProblem extends Error {
  override readonly name = 'InterviewProblem';
}

// What each question needs: the questions themselves are the product, so they get the best model; choosing what to
// read and wording an answer are routine.
export const STEP_MODELS = {
  find: { tier: ModelTier.Balanced, effort: Effort.Medium },
  look: { tier: ModelTier.Balanced, effort: Effort.Low },
  ask: { tier: ModelTier.Capable, effort: Effort.Medium },
  draft: { tier: ModelTier.Balanced, effort: Effort.Low },
} as const;

/** The longest of these takes a model a minute or two; past this it is not coming. */
const ASK_MS = 240_000;

const MAX_PARTS_LISTED = 150;

/** Reads a project and asks a model about it, one call per step of an interview. Writes nothing. */
export interface Reading {
  readonly findSubjects: (projectId: ProjectId, signal: AbortSignal) => Promise<Offer[]>;
  readonly writeQuestions: (
    projectId: ProjectId,
    subject: Subject,
    basis: readonly InterviewEvidence[],
    signal: AbortSignal,
  ) => Promise<InterviewQuestion[]>;
  readonly wordAnswers: (
    projectId: ProjectId,
    questions: readonly InterviewQuestion[],
    signal: AbortSignal,
  ) => Promise<InterviewDraft[]>;
}

export function createReading(deps: ReadingDeps): Reading {
  const { db, git, log } = deps;

  async function put<T>(
    step: keyof typeof STEP_MODELS,
    projectId: ProjectId,
    prompt: string,
    read: (reply: string) => T | null,
    signal: AbortSignal,
  ): Promise<T | null> {
    const question = deps.question(projectId, STEP_MODELS[step]);
    if (question.kind === 'declined')
      throw new InterviewProblem(
        question.reason === 'no_account'
          ? 'This project’s account can’t take a question now: it is signed out, paused, out of usage or has no model for this.'
          : 'This project’s account can’t start a session now.',
      );
    const reply = await question
      .ask(prompt, { timeoutMs: ASK_MS, signal })
      .catch((error: unknown) => {
        // Its words say what to do: sign in again, wait for usage, or try once more.
        if (error instanceof CompletionError)
          throw new InterviewProblem(error.message, { cause: error });
        throw error;
      });
    const answer = read(reply);
    if (answer === null)
      log.warn({ projectId, step, reply: reply.slice(0, 500) }, 'could not read an interview step');
    return answer;
  }

  /** The repository as it is, its tree keeping every part a record names in sight. */
  const repositoryOf = (
    projectId: ProjectId,
    alsoNamed: readonly string[],
    signal: AbortSignal,
  ): Promise<Repository> => {
    const project = getProject(db, projectId);
    const named = taggedRecords(db, projectId).flatMap((r) => r.tags.parts);
    return readRepository(
      git,
      project.repoPath,
      project.areas,
      [...new Set([...named, ...alsoNamed])],
      signal,
    );
  };

  const busiestFirst = (repo: Repository) =>
    repo.parts.toSorted((a, b) => b.changes.length - a.changes.length).slice(0, MAX_PARTS_LISTED);

  /** The code a subject is about: what a model chose to read and count of it. One that can't be read says nothing. */
  async function look(
    projectId: ProjectId,
    repo: Repository,
    subject: Subject,
    evidence: readonly InterviewEvidence[],
    signal: AbortSignal,
  ): Promise<Look> {
    const paths = tellingPaths(repo, subject.parts);
    if (paths.length === 0) return { files: [], searches: [] };
    const found = await put(
      'look',
      projectId,
      lookPrompt(subject, evidence, paths),
      (reply) => readLook(reply, new Set(paths)),
      signal,
    );
    return found ?? { files: [], searches: [] };
  }

  return {
    async findSubjects(projectId, signal) {
      const repo = await repositoryOf(projectId, [], signal);
      const recorded = recordedEvidence(db, projectId);
      const records = taggedRecords(db, projectId).map((r) => [...r.tags.parts, ...r.areaParts]);
      const own = [...recorded, ...busyEvidence(repo.parts, repo.commits.length, records)];
      const material = {
        projectName: getProject(db, projectId).name,
        evidence: evidenceToSearch(own),
        docs: await readDocs(git, repo, [], signal),
        parts: busiestFirst(repo),
        earlier: earlierSubjects(projectId),
      };
      const offers = await put(
        'find',
        projectId,
        findPrompt(material),
        (reply) => readOffers(reply, material),
        signal,
      );
      if (offers === null) throw new InterviewProblem('No interviews came back. Try again.');
      return offers;
    },

    async writeQuestions(projectId, subject, basis, signal) {
      const repo = await repositoryOf(projectId, subject.parts, signal);
      const recorded = recordedEvidence(db, projectId);
      const inForce = new Set(taggedRecords(db, projectId).map((r) => r.id));
      const offered = stillTrue(basis, recorded, inForce);
      const seen = new Set(offered.map((e) => e.text));
      const known = [...offered, ...recorded.filter((e) => !seen.has(e.text))];
      const { files, searches } = await look(
        projectId,
        repo,
        subject,
        offered.length > 0 ? offered : recorded,
        signal,
      );
      const counted = await countInCode(git, repo, searches, signal);
      const docs = await readDocs(git, repo, subject.parts, signal);
      const material = {
        subject,
        evidence: evidenceToAsk([...known, ...counted], docs),
        docs,
        files: await readFiles(git, repo, files, signal),
        parts: busiestFirst(repo),
        kinds: listKinds(db),
        earlier: earlierQuestions(projectId),
      };
      const questions = await put(
        'ask',
        projectId,
        askPrompt(material),
        (reply) => readQuestions(reply, material),
        signal,
      );
      if (questions === null || questions.length === 0)
        throw new InterviewProblem('No questions came back. Try again.');
      return questions;
    },

    async wordAnswers(projectId, questions, signal) {
      const picks = draftsOfPicks(questions);
      if (answeredInWords(questions).length === 0) return picks;
      const worded = await put(
        'draft',
        projectId,
        draftPrompt(questions),
        (reply) => readDrafts(reply, questions),
        signal,
      );
      if (worded === null)
        throw new InterviewProblem('Your answers are kept, but wording them failed. Try again.');
      return [...picks, ...worded].toSorted((a, b) => a.question - b.question);
    },
  };

  /** What not to offer again: each interview's subject, and what it asked. */
  function earlierSubjects(projectId: ProjectId): string[] {
    return listInterviews(db, projectId)
      .filter((i) => i.state !== InterviewState.Proposed)
      .map((i) => clipText([i.title, ...(i.questions ?? []).map((q) => q.ask)].join(' / '), 600));
  }

  /** The questions already put to the builder and answered, the ones left to agents included. */
  function earlierQuestions(projectId: ProjectId): string[] {
    return listInterviews(db, projectId)
      .flatMap((i) => i.questions ?? [])
      .filter((q) => q.answer !== null)
      .map((q) => (q.answer?.kind === 'agents_decide' ? `${q.ask} (left to the agents)` : q.ask));
  }
}
