import {
  Answerer,
  clipText,
  ConflictError,
  INTERVIEW_VIA,
  InterviewRecordType,
  InterviewState,
  InvalidError,
  KnowledgeItemKind,
  KnowledgeScope,
  KnowledgeState,
  TopicKey,
  topicKeyFrom,
  type InterviewCreate,
  type InterviewDto,
  type InterviewId,
  type InterviewQuestion,
  type InterviewReply,
  type InterviewSave,
  type InterviewsDto,
  type KnowledgeRef,
  type ProjectId,
} from '@10db/contracts';
import {
  changeInterview,
  freeKey,
  getDecisionDto,
  getInterview,
  getPrinciple,
  getProject,
  insertInterview,
  listInterviews,
  replaceProposedInterviews,
  type InterviewRow,
  type WriteContext,
} from '@10db/db';
import type { StateStore } from '../events';
import {
  createPrinciple,
  recordDecision,
  supersedeDecisionRecord,
  supersedePrincipleRecord,
} from '../knowledge';
import type { Logger } from '../log';
import { answeredInWords, draftsOfPicks } from './draft-question';
import { InterviewProblem, type Reading } from './reading';

/** The interview routes' side of the services. */
export interface InterviewServices {
  listInterviews(projectId: ProjectId): InterviewsDto;
  /** Starts reading the project for subjects and returns at once; one read runs at a time. */
  findInterviews(projectId: ProjectId): InterviewsDto;
  /** An agent's is marked as its own, and only one of a project's interviews may be waiting when it asks. */
  createInterview(projectId: ProjectId, body: InterviewCreate, by: Answerer): InterviewDto;
  /** Starts writing its questions and returns at once. */
  startInterview(id: InterviewId): InterviewDto;
  answerInterview(id: InterviewId, body: InterviewReply): InterviewDto;
  /** Turns the answers into drafts to check: at once for picked options, by a model for the builder's own words. */
  finishInterview(id: InterviewId): InterviewDto;
  /** Saves the drafts the builder kept, all or none, and ends the interview. */
  saveInterview(id: InterviewId, body: InterviewSave): InterviewDto;
  dismissInterview(id: InterviewId): InterviewDto;
}

export interface Interviews extends InterviewServices {
  /** Ends what is being read or written; each can be started again. */
  readonly stop: () => Promise<void>;
}

interface Job {
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

const TITLE_MAX = 60;

/** What a card says when something other than the account or the answer went wrong. */
const WENT_WRONG = 'Something went wrong. Try again.';

/**
 * Keeps each project's interviews. What a model is doing, and why it last came to nothing, is held in memory only:
 * after a restart an interview with no questions yet can be started again, and its answers are in the database.
 */
export function createInterviews(deps: {
  readonly state: StateStore;
  readonly reading: Reading;
  readonly log: Logger;
}): Interviews {
  const { state, reading, log } = deps;
  const { db } = state;
  const finding = new Map<ProjectId, Job>();
  const findProblems = new Map<ProjectId, string>();
  const writing = new Map<InterviewId, Job & { readonly what: 'questions' | 'drafts' }>();
  const problems = new Map<InterviewId, string>();
  let stopped = false;

  /** Nothing would wait for work begun now, and it would write to a database that has closed. */
  const refuseWhenStopped = (): void => {
    if (stopped) throw new ConflictError('10db is stopping. Try again once it is back.');
  };

  /** Runs `work` on its own; one that fails leaves its words in `trouble`, and one that was ended leaves nothing. */
  function begin<K extends string>(
    key: K,
    trouble: Map<K, string>,
    work: (signal: AbortSignal) => Promise<void>,
    after: () => void,
  ): Job {
    refuseWhenStopped();
    const controller = new AbortController();
    trouble.delete(key);
    const done = work(controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        trouble.set(key, error instanceof InterviewProblem ? error.message : WENT_WRONG);
        log.warn({ err: error, key }, 'an interview step failed');
      })
      .finally(after);
    return { controller, done };
  }

  const dtoOf = (row: InterviewRow): InterviewDto => ({
    ...row,
    parts: [...row.parts],
    basis: [...row.basis],
    questions: row.questions === null ? null : [...row.questions],
    drafts: row.drafts === null ? null : [...row.drafts],
    busy: writing.get(row.id)?.what ?? null,
    problem: problems.get(row.id) ?? null,
  });

  const read = (id: InterviewId): InterviewDto => dtoOf(getInterview(db, id));

  const listed = (projectId: ProjectId): InterviewsDto => {
    getProject(db, projectId);
    return {
      interviews: listInterviews(db, projectId)
        .filter((i) => i.state !== InterviewState.Dismissed)
        .map(dtoOf),
      finding: finding.has(projectId),
      problem: findProblems.get(projectId) ?? null,
    };
  };

  /** An interview that is being held and not being written to by a model. */
  function held(
    id: InterviewId,
  ): InterviewRow & { readonly questions: readonly InterviewQuestion[] } {
    const row = getInterview(db, id);
    const { questions } = row;
    if (row.state !== InterviewState.Open || questions === null)
      throw new ConflictError('This interview has no questions to answer now.');
    if (writing.has(id)) throw new ConflictError('10db is still working on this interview.');
    return { ...row, questions };
  }

  function writeQuestions(row: InterviewRow): void {
    const job = begin(
      row.id,
      problems,
      async (signal) => {
        const questions = await reading.writeQuestions(row.projectId, row, row.basis, signal);
        signal.throwIfAborted();
        state.write((ctx) => {
          changeInterview(ctx, row.id, { questions });
        });
      },
      () => writing.delete(row.id),
    );
    writing.set(row.id, { ...job, what: 'questions' });
  }

  /**
   * Whether an answer takes this record's place: it does while the record is in force. One that is gone, or that this
   * save already replaced, leaves nothing to replace. One somebody changed since is not what the builder was shown, so
   * the save stops and says so.
   */
  function replaceable(
    ctx: WriteContext,
    projectId: ProjectId,
    ref: KnowledgeRef,
    replaced: ReadonlySet<string>,
  ): boolean {
    const old =
      ref.kind === KnowledgeItemKind.Decision
        ? getDecisionDto(ctx.tx, ref.id)
        : getPrinciple(ctx.tx, ref.id);
    if (old.projectId !== projectId)
      throw new InvalidError('replaces: only a record of this project can be replaced here');
    if (old.state === KnowledgeState.Superseded && !replaced.has(ref.id))
      throw new ConflictError(
        `“${clipText('statement' in old ? old.statement : old.choice, 120)}” has changed since this interview was written. Untick “Replace what was there” under your answer to save it beside the new one.`,
      );
    return old.state === KnowledgeState.Current;
  }

  function saveRecord(
    ctx: WriteContext,
    row: InterviewRow,
    question: InterviewQuestion,
    record: InterviewSave['records'][number],
    /** The records this save has already put something in the place of. */
    replaced: Set<string>,
  ): void {
    const { answer } = question;
    if (answer?.kind !== 'said')
      throw new InvalidError('question: only an answered question can be saved');
    const picked = answer.option === null ? null : (question.options[answer.option]?.label ?? null);
    const words = answer.words === '' ? null : answer.words;
    const said = [...(picked === null ? [] : [`“${picked}”`]), ...(words === null ? [] : [words])];
    const source = { via: INTERVIEW_VIA, sessionId: row.id };
    const { text, tags, type, replaces } = record;
    if (type === InterviewRecordType.Decision) {
      const body = {
        scope: KnowledgeScope.Project,
        question: question.ask,
        choice: text,
        rationale: `Answered in an interview: ${said.join(' ')}`,
        tags,
        source,
      };
      if (replaces === null) recordDecision(ctx, row.projectId, body, Answerer.Builder);
      else if (replaces.kind !== KnowledgeItemKind.Decision)
        throw new InvalidError('replaces: a decision can only replace a decision');
      else if (replaceable(ctx, row.projectId, replaces, replaced)) {
        supersedeDecisionRecord(ctx, replaces.id, body, Answerer.Builder);
        replaced.add(replaces.id);
      } else recordDecision(ctx, row.projectId, body, Answerer.Builder);
      return;
    }
    const body = {
      scope: KnowledgeScope.Project,
      statement: text,
      kind: type,
      // The builder's own words are its quote.
      rationale: `Answered in an interview: “${question.ask}”${picked === null ? '' : ` “${picked}”`}`,
      tags,
      source,
      ...(words === null ? {} : { quote: words }),
    };
    // A new principle takes the place of the one with its key, and the key comes of its first words: with a free key it
    // replaces only what the builder was shown.
    const keyOf = (key: string) => TopicKey.parse(freeKey(ctx.tx, row.projectId, key));
    const add = (): void => {
      const topicKey = keyOf(topicKeyFrom(text));
      createPrinciple(ctx, row.projectId, { ...body, topicKey }, Answerer.Builder);
    };
    if (replaces === null) add();
    else if (replaces.kind !== KnowledgeItemKind.Principle)
      throw new InvalidError('replaces: a rule or a preference can only replace one');
    else if (replaceable(ctx, row.projectId, replaces, replaced)) {
      const old = getPrinciple(ctx.tx, replaces.id);
      supersedePrincipleRecord(
        ctx,
        replaces.id,
        // An area's principle moves to the project, where another may hold its key.
        {
          ...body,
          ...(old.scope === KnowledgeScope.Area ? { topicKey: keyOf(old.topicKey) } : {}),
        },
        Answerer.Builder,
      );
      replaced.add(replaces.id);
    } else add();
  }

  return {
    listInterviews: listed,

    findInterviews(projectId) {
      getProject(db, projectId);
      if (!finding.has(projectId))
        finding.set(
          projectId,
          begin(
            projectId,
            findProblems,
            async (signal) => {
              const offers = await reading.findSubjects(projectId, signal);
              signal.throwIfAborted();
              if (offers.length === 0)
                throw new InterviewProblem(
                  'Nothing worth asking about turned up. Name a subject of your own instead.',
                );
              state.write((ctx) => {
                replaceProposedInterviews(ctx, projectId, offers);
              });
            },
            () => finding.delete(projectId),
          ),
        );
      return listed(projectId);
    },

    createInterview(projectId, { about, parts }, by) {
      getProject(db, projectId);
      refuseWhenStopped();
      const byAgent = by === Answerer.Agent;
      // Each one costs the project's account two questions, and the builder has to hold it.
      if (byAgent && listInterviews(db, projectId).some((i) => i.state === InterviewState.Open))
        throw new ConflictError(
          'An interview of this project is already waiting for the builder. Ask for another once it is finished.',
        );
      const named = parts.map((p) => p.split('/').at(-1) ?? p).join(', ');
      const row = state.write((ctx) =>
        insertInterview(ctx, projectId, InterviewState.Open, {
          title: clipText(about === '' ? `About ${named}` : about, TITLE_MAX),
          reason: [
            ...(byAgent ? ['An agent asked for this one.'] : []),
            ...(about.length > TITLE_MAX ? [about] : []),
          ].join(' '),
          parts,
          basis: [],
        }),
      );
      writeQuestions(row);
      return read(row.id);
    },

    startInterview(id) {
      const row = getInterview(db, id);
      if (row.state !== InterviewState.Proposed && row.state !== InterviewState.Open)
        throw new ConflictError('This interview has ended.');
      if (row.questions !== null || writing.has(id)) return read(id);
      state.write((ctx) => {
        changeInterview(ctx, id, { state: InterviewState.Open });
      });
      writeQuestions(row);
      return read(id);
    },

    answerInterview(id, { question, answer }) {
      const { questions } = held(id);
      const asked = questions[question];
      if (asked === undefined) throw new InvalidError('question: there is no such question');
      if (answer.kind === 'said' && answer.option !== null && !(answer.option in asked.options))
        throw new InvalidError('answer.option: there is no such option');
      const next: InterviewQuestion =
        answer.kind === 'skip'
          ? { ...asked, answer: null, skips: asked.skips + 1 }
          : { ...asked, answer };
      state.write((ctx) => {
        // Drafts are of the answers as they were.
        changeInterview(ctx, id, { questions: questions.with(question, next), drafts: null });
      });
      problems.delete(id);
      return read(id);
    },

    finishInterview(id) {
      const { questions, projectId } = held(id);
      if (answeredInWords(questions).length === 0) {
        state.write((ctx) => {
          changeInterview(ctx, id, { drafts: draftsOfPicks(questions) });
        });
        return read(id);
      }
      const job = begin(
        id,
        problems,
        async (signal) => {
          const drafts = await reading.wordAnswers(projectId, questions, signal);
          signal.throwIfAborted();
          state.write((ctx) => {
            changeInterview(ctx, id, { drafts });
          });
        },
        () => writing.delete(id),
      );
      writing.set(id, { ...job, what: 'drafts' });
      return read(id);
    },

    saveInterview(id, { records }) {
      const row = held(id);
      if (row.drafts === null) throw new ConflictError('Finish the interview before saving it.');
      state.write((ctx) => {
        const replaced = new Set<string>();
        for (const record of records) {
          const question = row.questions[record.question];
          if (question === undefined) throw new InvalidError('question: there is no such question');
          saveRecord(ctx, row, question, record, replaced);
        }
        changeInterview(ctx, id, { state: InterviewState.Done, saved: records.length });
      });
      return read(id);
    },

    dismissInterview(id) {
      const row = getInterview(db, id);
      if (row.state === InterviewState.Done) throw new ConflictError('This interview has ended.');
      writing.get(id)?.controller.abort();
      state.write((ctx) => {
        changeInterview(ctx, id, { state: InterviewState.Dismissed });
      });
      return read(id);
    },

    async stop() {
      stopped = true;
      const jobs = [...finding.values(), ...writing.values()];
      for (const { controller } of jobs) controller.abort();
      await Promise.all(jobs.map((job) => job.done));
    },
  };
}
