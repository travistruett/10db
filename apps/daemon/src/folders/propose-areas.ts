import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AreaProposalSource,
  type ProjectDto,
  WHOLE_REPOSITORY_GLOBS,
  type AreaProposalResult,
  type ProposedArea,
} from '@10db/contracts';
import { equalOrUnder, type Git } from '../git';
import { deriveAreaCandidates, mergeCoupledCandidates } from './area-candidates';
import { areasFromModel, areasFromStructure, namingPrompt } from './area-naming';
import { broadAreaSplit } from './broad-areas';

/** How many of the latest commits are read for files that change together. */
const HISTORY_COMMITS = 400;

/** The project a question runs for: its account and the harness it runs on that account. */
export type NamedProject = Pick<ProjectDto, 'accountId' | 'harnesses'>;

/**
 * Asks a model one question and returns its text. The prompt carries paths from the repository as
 * data; the model gets no tool and no file, so it can read and run nothing of the repository's.
 * Aborting `signal` must stop the question and end any process it started. The question runs on `on`'s
 * account and harness, the default account when none is given (a folder not yet a project).
 */
export type AreaNamer = (
  prompt: string,
  signal?: AbortSignal,
  on?: NamedProject,
) => Promise<string>;

/**
 * How long the model may take to name the areas before they are named from their paths instead.
 * Shorter than the desktop's wait for the whole proposal, so the model's process ends first.
 */
export const NAMING_MS = 30_000;

export interface ProposeAreasDeps {
  readonly git: Git;
  /** Names and merges the candidates; null leaves them named from their paths. */
  readonly namer: AreaNamer | null;
  /** Overrides `NAMING_MS`. */
  readonly namingMs?: number;
  /** The data dir, the lane temp root and the worktree root: 10db's own places. */
  readonly protectedRoots: readonly string[];
}

const EVERYTHING: ProposedArea = {
  name: 'repo',
  reason: 'The repository has no committed files yet, so one area holds them all.',
  globs: [...WHOLE_REPOSITORY_GLOBS],
};

const refuse = (message: string): AreaProposalResult => ({ ok: false, message });

function realOrResolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

async function named(
  namer: AreaNamer | null,
  candidates: Parameters<typeof namingPrompt>[0],
  namingMs: number,
  caller: AbortSignal | undefined,
): Promise<{ areas: ProposedArea[]; source: AreaProposalSource }> {
  if (namer !== null && caller?.aborted !== true) {
    // One signal for the question: it ends when the caller gives up or the bound passes.
    const question = new AbortController();
    const stop = () => {
      question.abort();
    };
    const timer = setTimeout(stop, namingMs);
    caller?.addEventListener('abort', stop, { once: true });
    const ended = new Promise<null>((resolve) => {
      question.signal.addEventListener(
        'abort',
        () => {
          resolve(null);
        },
        { once: true },
      );
    });
    try {
      const asked = namer(namingPrompt(candidates), question.signal);
      // A namer that ignores its signal still must not hold the proposal past the bound.
      asked.catch(() => undefined);
      const text = await Promise.race([asked, ended]);
      const areas = text === null ? null : areasFromModel(text, candidates);
      if (areas !== null) return { areas, source: AreaProposalSource.Model };
    } catch {
      // A model that is unavailable or slow costs the builder the names, not the proposal.
    } finally {
      clearTimeout(timer);
      caller?.removeEventListener('abort', stop);
      // The question is over whichever way it ended: nothing it started may keep running.
      question.abort();
    }
  }
  return { areas: areasFromStructure(candidates), source: AreaProposalSource.Structure };
}

/**
 * Each area that is a folder of sibling packages (`broadAreaSplit`) as its core and one area per
 * package, so a new project never starts with one area every task of that folder waits on.
 */
function splitBroad(areas: readonly ProposedArea[], files: readonly string[]): ProposedArea[] {
  const taken = new Set(areas.map((a) => a.name));
  return areas.flatMap((area): ProposedArea[] => {
    const split = broadAreaSplit(area, files, taken);
    if (split === null) return [area];
    for (const part of split.parts) taken.add(part.name);
    return [
      { ...split.core, reason: area.reason },
      ...split.parts.map((part) => ({
        ...part,
        reason: `One package of ${area.name}, so its tasks run beside the others'.`,
      })),
    ];
  });
}

/**
 * Areas for the repository at `path`, each with its globs and a one-line reason. The signals are the
 * tracked files at HEAD and the files that changed together in recent commits, both read through git's
 * plumbing; no file in the checkout is opened and no program the repository names is run. A model then
 * names and merges the candidates, and when it is absent or answers badly they are named from their
 * paths. The same function serves a new project and, later, Settings.
 */
export async function proposeAreas(
  deps: ProposeAreasDeps,
  path: string,
  signal?: AbortSignal,
): Promise<AreaProposalResult> {
  const given = realOrResolved(path);
  if (deps.protectedRoots.some((p) => equalOrUnder(given, realOrResolved(p))))
    return refuse('10db keeps its own files here; choose another folder.');

  const survey = await deps.git.survey(given, HISTORY_COMMITS);
  if ('refused' in survey)
    return refuse(
      survey.refused === 'not_a_repository'
        ? "This folder isn't a git repository."
        : survey.refused === 'bare_repository'
          ? 'This is a bare repository; choose a checkout.'
          : survey.message,
    );

  const candidates = mergeCoupledCandidates(deriveAreaCandidates(survey.files), survey.commits);
  // A repository with nothing committed yet has no seam to find: one area holds whatever comes.
  if (candidates.length === 0)
    return { ok: true, proposal: { areas: [EVERYTHING], namedBy: AreaProposalSource.Structure } };
  const { areas, source } = await named(deps.namer, candidates, deps.namingMs ?? NAMING_MS, signal);
  return { ok: true, proposal: { areas: splitBroad(areas, survey.files), namedBy: source } };
}
