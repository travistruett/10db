import {
  ConflictError,
  LinearConventionReadKind,
  type LinearConventionRead,
  type ProjectId,
} from '@10db/contracts';
import { getProject, setAppSetting } from '@10db/db';
import { z } from 'zod';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { AreaNamer } from '../folders';
import type { Git } from '../git';
import type { Logger } from '../log';
import { CompletionError } from '../sessions';
import {
  conventionPrompt,
  linearSections,
  parseConventionAnswer,
  type DocText,
} from './convention-text';
import { conventionKey, conventionReadOf, reporterSettings } from './reporter-settings';

/** How long the model may take to answer before the read is given up and nothing is written. */
export const CONVENTION_ASK_MS = 90_000;
/** The most docs read, and the most bytes of any one. */
const MAX_DOCS = 200;
const MAX_DOC_BYTES = 48 * 1024;

const NAMED_DOC = /^(?:AGENTS|CLAUDE|README|CONTRIBUTING)\.md$/u;

/** The tracked files a convention may be written in: instruction files and READMEs, then everything under docs/. */
function docPaths(tracked: readonly string[]): string[] {
  const named = tracked.filter((p) => NAMED_DOC.test(p.slice(p.lastIndexOf('/') + 1)));
  const docs = tracked.filter((p) => p.startsWith('docs/') && p.endsWith('.md'));
  return [...new Set([...named.sort(), ...docs.sort()])].slice(0, MAX_DOCS);
}

export interface ConventionReader {
  /**
   * Reads the project's docs for its Linear status convention and stores what it found, for the builder to
   * confirm; a read already running is joined. A slow or failed model throws `ConflictError` and writes nothing,
   * so an earlier read stays.
   */
  read(projectId: ProjectId): Promise<LinearConventionRead>;
  /** Reads in the background unless a convention is confirmed or the docs were read at this HEAD already. */
  schedule(projectId: ProjectId): void;
}

export interface ConventionReaderDeps {
  readonly state: StateStore;
  readonly git: Pick<Git, 'survey' | 'commitAt' | 'fileAt'>;
  /** The model question the areas use: text in, text out, no tool. Null when there is no model. */
  readonly asker: AreaNamer | null;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Overrides `CONVENTION_ASK_MS`. */
  readonly askMs?: number;
}

/** The model's reply, or null when it is not back within `ms`; a `CompletionError` says why none can be asked. */
async function ask(
  asker: AreaNamer,
  prompt: string,
  ms: number,
  on: Parameters<AreaNamer>[2],
): Promise<string | null> {
  const question = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      question.abort();
      resolve(null);
    }, ms);
  });
  try {
    const asked = asker(prompt, question.signal, on);
    // An asker that ignores its signal still must not hold the read past the bound.
    asked.catch(() => undefined);
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
    question.abort();
  }
}

export function createConventionReader(deps: ConventionReaderDeps): ConventionReader {
  const running = new Map<ProjectId, Promise<LinearConventionRead>>();

  const save = (projectId: ProjectId, read: LinearConventionRead): LinearConventionRead => {
    deps.state.write((ctx) => {
      setAppSetting(ctx, conventionKey(projectId), z.json().parse(read));
    });
    return read;
  };

  async function look(projectId: ProjectId): Promise<LinearConventionRead> {
    const project = getProject(deps.state.db, projectId);
    const readAt = deps.clock.now().toISOString();
    const none = (why: string, commit: string | null): LinearConventionRead =>
      save(projectId, { kind: LinearConventionReadKind.None, why, commit, readAt });
    const survey = await deps.git.survey(project.repoPath, 0);
    if ('refused' in survey || survey.files.length === 0)
      return none("10db couldn't read this project's files.", null);
    const commit = await deps.git.commitAt(project.repoPath, 'HEAD');
    const docs: DocText[] = [];
    for (const path of docPaths(survey.files)) {
      const found = await deps.git.fileAt(project.repoPath, commit, path, MAX_DOC_BYTES);
      if (found.kind === 'file') docs.push({ path, text: found.text });
    }
    const sections = linearSections(docs);
    if (sections.length === 0) return none("None of this project's docs mention Linear.", commit);
    if (deps.asker === null) return none('There is no model to read the docs with.', commit);
    let reply: string | null;
    try {
      reply = await ask(
        deps.asker,
        conventionPrompt(sections),
        deps.askMs ?? CONVENTION_ASK_MS,
        project,
      );
    } catch (error) {
      // Why no question can be asked (no account, or one that refused) is a lasting answer, said as it is.
      // A call that fails can also pass, so it never replaces a convention already found.
      if (
        error instanceof CompletionError &&
        conventionReadOf(deps.state.db, projectId)?.kind !== LinearConventionReadKind.Found
      )
        return none(error.message, commit);
      throw new ConflictError(
        error instanceof CompletionError
          ? `10db couldn't read the docs. ${error.message}`
          : "10db couldn't read the docs just now. Try again.",
      );
    }
    if (reply === null)
      throw new ConflictError('The model was not available in time, so nothing changed.');
    const parsed = parseConventionAnswer(
      reply,
      sections.map((s) => s.path),
    );
    if (parsed === null)
      return none(
        `The docs mention Linear (${sections.map((s) => s.path).join(', ')}) but state no status convention 10db could use.`,
        commit,
      );
    return save(projectId, {
      kind: LinearConventionReadKind.Found,
      convention: parsed.convention,
      source: parsed.source,
      commit,
      readAt,
    });
  }

  function read(projectId: ProjectId): Promise<LinearConventionRead> {
    const joined = running.get(projectId);
    if (joined !== undefined) return joined;
    const started = look(projectId).finally(() => {
      running.delete(projectId);
    });
    running.set(projectId, started);
    return started;
  }

  async function maybeRead(projectId: ProjectId): Promise<void> {
    if (reporterSettings(deps.state.db, projectId).convention !== undefined) return;
    const earlier = conventionReadOf(deps.state.db, projectId);
    if (earlier !== null) {
      const head = await deps.git.commitAt(getProject(deps.state.db, projectId).repoPath, 'HEAD');
      if (earlier.commit === head) return;
    }
    await read(projectId);
  }

  return {
    read,
    schedule(projectId) {
      maybeRead(projectId).catch((error: unknown) => {
        deps.logger.warn(
          { projectId, err: error instanceof Error ? error.message : String(error) },
          'linear convention not read',
        );
      });
    },
  };
}
