import {
  evalGapPath,
  type EvalSuggestRequest,
  type EvalSuggestResult,
  type EvalSuggestStatusDto,
  type ProjectId,
} from '@10db/contracts';
import { getProject, listOpenTasks, type DbReader } from '@10db/db';
import { basename } from 'node:path';
import { askWithin, type AreaNamer } from '../folders';
import type { Git } from '../git';
import { isSecretFileName } from '../guard';
import type { Logger } from '../log';
import { CompletionError, NO_DEFAULT_ACCOUNT } from '../sessions';
import type { AssessFile } from './assess-prompt';
import { readWithinBudget } from './bounded-texts';
import { findCallSites, patternsOf, STOCK_CALL_PATTERNS } from './call-sites';
import { readEvalManifest } from './manifest-store';
import { modelPaths, proposalSignals } from './proposal-signals';
import type { EvalsService } from './service';
import { parseProposals, parseSuggestAnswer, type SuggestAnswer } from './suggest-answer';
import { evalProposalsPrompt, evalSuggestPrompt } from './suggest-prompt';

/** How long the model may take to answer one wizard question. */
export const SUGGEST_MS = 60_000;

/** How long it may take to say which evals the project is missing, which it reads more for. */
export const PROPOSE_MS = 150_000;
/** How far back fixes are looked for. */
const MAX_COMMITS = 500;

/** The code a suggestion reads: a few files at HEAD, short ones, so a question stays cheap. */
const MAX_FILES = 4;
/** The code read to say which evals are missing: the files the strongest evidence is about. */
const MAX_PROPOSAL_FILES = 10;
const MAX_FILE_BYTES = 24 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024;
const MAX_LINES = 200;
const MAX_LINE_CHARS = 200;

export interface EvalSuggester {
  /** Whether the project has a model to ask, so the wizard can hide its buttons and say why. */
  status(projectId: ProjectId): EvalSuggestStatusDto;
  /** Asks the project's model one question; never throws for a model that is absent or slow. */
  suggest(
    projectId: ProjectId,
    request: EvalSuggestRequest,
    signal?: AbortSignal,
  ): Promise<EvalSuggestResult>;
}

export interface EvalSuggesterDeps {
  readonly db: DbReader;
  readonly git: Pick<Git, 'survey' | 'surveyTexts' | 'history' | 'grepAt'>;
  readonly evals: Pick<EvalsService, 'read'>;
  /** The model question the areas use: it gets text and no tool. Null when there is no model. */
  readonly asker: AreaNamer | null;
  readonly logger: Logger;
  /** Overrides `SUGGEST_MS` and `PROPOSE_MS`. */
  readonly askMs?: number;
}

const NONE_YET =
  'Suggestions need a model 10db can ask, and this project has none yet. New Eval works without one: fill each step in yourself.';

const refuse = (message: string, unavailable: boolean): EvalSuggestResult => ({
  ok: false,
  unavailable,
  message,
});

const cut = (line: string): string =>
  line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS - 1)}…` : line;

/**
 * The files a suggestion reads: the paths a gap names, at HEAD and bounded. A secret file (`.env*`) is never
 * read, however it is named: `where` comes from an assessment or an agent's manifest, and a lane's sandbox keeps
 * those files from the agent too.
 */
export async function readSuggestionFiles(
  git: Pick<Git, 'surveyTexts'>,
  repoPath: string,
  where: readonly string[],
  maxFiles = MAX_FILES,
): Promise<AssessFile[]> {
  const wanted = [...new Set(where.map(evalGapPath))]
    .filter((path) => !isSecretFileName(basename(path)))
    .slice(0, maxFiles);
  if (wanted.length === 0) return [];
  const read = await readWithinBudget(git, repoPath, wanted, {
    maxBytes: MAX_FILE_BYTES,
    maxTotalBytes: MAX_TOTAL_BYTES,
  });
  return wanted.flatMap((path): AssessFile[] => {
    const text = read.texts.get(path);
    if (text === undefined) return [];
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    return [{ path, lines: lines.slice(0, MAX_LINES).map(cut) }];
  });
}

/** A question ready for the model, and how its reply is read. */
interface Question {
  readonly prompt: string;
  readonly ms: number;
  readonly parse: (reply: string) => SuggestAnswer;
}

/**
 * Answers the New Eval wizard's suggest buttons and the Evals page's Suggest Evals: one question to a model of the
 * project's account (the assessment's way of asking: text in, no tool, the efficient tier) with the files it is
 * about read at HEAD. The answer is parsed and shown for the builder to accept; nothing is recorded.
 */
export function createEvalSuggester(deps: EvalSuggesterDeps): EvalSuggester {
  const status = (): EvalSuggestStatusDto => {
    return deps.asker === null
      ? { available: false, reason: NONE_YET }
      : { available: true, reason: null };
  };

  /** What the project says it is missing; null when nothing in it points at an eval, so no model is asked. */
  async function proposalsQuestion(
    projectId: ProjectId,
    repoPath: string,
    signal: AbortSignal | undefined,
  ): Promise<Question | null> {
    const [evals, survey, commits] = await Promise.all([
      deps.evals.read(projectId, repoPath),
      deps.git.survey(repoPath, 0, signal),
      deps.git.history(repoPath, MAX_COMMITS, signal),
    ]);
    const tracked = new Set('refused' in survey ? [] : survey.files);
    const manifest = readEvalManifest(deps.db, projectId);
    const calls = await findCallSites(
      deps.git,
      repoPath,
      evals.commit ?? 'HEAD',
      manifest === null ? STOCK_CALL_PATTERNS : patternsOf(manifest),
    ).catch(() => null);
    const callFiles = new Set(calls?.sites.map((site) => site.path));
    const signals = proposalSignals({
      evals,
      commits,
      openTasks: listOpenTasks(deps.db, projectId),
      tracked,
      isModelPath: modelPaths(callFiles, manifest),
    });
    if (signals.length === 0) return null;
    const files = await readSuggestionFiles(
      deps.git,
      repoPath,
      // Each signal's most telling file, then the rest of the model code, so one big fix can't take every place.
      [...signals.filter((s) => s.aboutModel).flatMap((s) => s.paths.slice(0, 1)), ...callFiles],
      MAX_PROPOSAL_FILES,
    );
    return {
      prompt: evalProposalsPrompt({ suites: evals.suites, signals, files }),
      ms: deps.askMs ?? PROPOSE_MS,
      parse: (reply) =>
        parseProposals(
          reply,
          signals,
          new Set([...signals.flatMap((s) => s.paths), ...files.map((f) => f.path)]),
        ),
    };
  }

  async function questionOf(
    projectId: ProjectId,
    repoPath: string,
    request: EvalSuggestRequest,
    signal: AbortSignal | undefined,
  ): Promise<Question | null> {
    if (request.kind === 'evals') return proposalsQuestion(projectId, repoPath, signal);
    const files = await readSuggestionFiles(deps.git, repoPath, request.where).catch(() => []);
    return {
      prompt: evalSuggestPrompt(request, files),
      ms: deps.askMs ?? SUGGEST_MS,
      parse: (reply) => parseSuggestAnswer(request.kind, reply),
    };
  }

  return {
    status,
    async suggest(projectId, request, signal) {
      const asker = deps.asker;
      if (asker === null) return refuse(NONE_YET, true);
      const project = getProject(deps.db, projectId);
      let failure: unknown = null;
      const capture: AreaNamer = async (prompt, signal2, on) => {
        try {
          return await asker(prompt, signal2, on);
        } catch (error) {
          failure = error;
          throw error;
        }
      };
      try {
        const question = await questionOf(projectId, project.repoPath, request, signal);
        if (question === null) return { ok: true, answer: { kind: 'evals', evals: [] } };
        const reply = await askWithin(capture, question.prompt, question.ms, signal, project);
        if (failure instanceof CompletionError) {
          if (failure.message === NO_DEFAULT_ACCOUNT) return refuse(NONE_YET, true);
          return refuse(failure.message, false);
        }
        if (reply === null) return refuse('The model was not available in time. Try again.', false);
        const parsed = question.parse(reply);
        return parsed.ok ? { ok: true, answer: parsed.answer } : refuse(parsed.reason, false);
      } catch (error) {
        deps.logger.warn(
          { projectId, err: error instanceof Error ? error.message : String(error) },
          'eval suggestion failed',
        );
        return refuse("10db couldn't get a suggestion. Try again.", false);
      }
    },
  };
}
