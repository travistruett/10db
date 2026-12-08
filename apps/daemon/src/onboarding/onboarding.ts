import {
  OnboardingRowState,
  OnboardingState,
  OnboardingStep,
  type OnboardingFact,
  type OnboardingRunDto,
  type OnboardingWhy,
  type ProjectAppStatusDto,
  type ProjectId,
} from '@10db/contracts';
import { getProject, listActiveProjects } from '@10db/db';
import { readAppPreviewHealth } from '../app-preview-health';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { Git } from '../git';
import type { Logger } from '../log';
import { maskedProse } from '../pictures';
import { draftProjectFile } from './draft-rule';
import { readRepoFacts } from './repo-facts';
import {
  initialRows,
  readRecord,
  runDto,
  withRow,
  writeRecord,
  type OnboardingRecord,
} from './run-record';

// One run per project: Notice reads the repository at its base and drafts what 10db would run; the proof of
// that draft in a throwaway copy follows it. Every start goes through `start`, which joins a run in flight.

export interface OnboardingDeps {
  readonly state: Pick<StateStore, 'db' | 'write'>;
  readonly git: Pick<
    Git,
    'remoteTrackingCommit' | 'branchTip' | 'remoteUrl' | 'fileAt' | 'filesAt'
  >;
  readonly clock: Clock;
  readonly logger: Pick<Logger, 'warn'>;
}

export interface Onboarding {
  /** Starts the project's run, or joins the one in flight (setting repairAllowed when `repair`). */
  start(
    projectId: ProjectId,
    why: OnboardingWhy,
    options: { readonly repair: boolean },
  ): OnboardingRunDto;
  /** Lets the run finish without the window: it keeps going, and its end reaches the sidebar and the Inbox. */
  background(projectId: ProjectId): void;
  get(projectId: ProjectId): OnboardingRunDto | null;
  statuses(): readonly ProjectAppStatusDto[];
  /** Aborts every run in flight and waits for each to stop. */
  stop(): Promise<void>;
}

/** Said when nothing in the repository serves pages, so nothing is proved. */
export const NO_APP_SENTENCE =
  '10db found nothing here that serves pages, so pictures are off. Settings › App Preview can name a start command.';
/** Said while no proof exists to run. */
export const NOT_PROVED_SENTENCE = 'Not proved yet';

const IN_FLIGHT: readonly OnboardingState[] = [
  OnboardingState.Noticing,
  OnboardingState.Proving,
  OnboardingState.Repairing,
];

class BaseUnreadableError extends Error {
  override readonly name = 'BaseUnreadableError';
}

interface Live {
  readonly controller: AbortController;
  done: Promise<void>;
}

export function createOnboarding(deps: OnboardingDeps): Onboarding {
  const live = new Map<ProjectId, Live>();
  const now = (): string => deps.clock.now().toISOString();

  function save(record: OnboardingRecord): void {
    deps.state.write((ctx) => {
      writeRecord(ctx, record);
    });
  }

  /** The commit Notice reads: origin's base branch, else the local one when there is no origin. */
  async function baseCommit(projectId: ProjectId): Promise<string> {
    const { repoPath, baseBranch } = getProject(deps.state.db, projectId);
    // The local branch is read only for a project with no origin: with one, a file committed in the folder
    // and not pushed is not the base's, and the remote-tracking ref is what every other reader trusts.
    const remote = await deps.git.remoteTrackingCommit(repoPath, baseBranch);
    const commit =
      remote ??
      ((await deps.git.remoteUrl(repoPath, 'origin')) === null
        ? await deps.git.branchTip(repoPath, baseBranch)
        : null);
    if (commit === null) throw new BaseUnreadableError(`there is no branch ${baseBranch} to read`);
    return commit;
  }

  async function notice(projectId: ProjectId, signal: AbortSignal): Promise<void> {
    const project = getProject(deps.state.db, projectId);
    const sha = await baseCommit(projectId);
    const facts = await readRepoFacts({ git: deps.git }, project, sha, signal);
    const draft = draftProjectFile(facts);
    signal.throwIfAborted();
    const record = readRecord(deps.state.db, projectId);
    if (record === null) return;
    const ended = now();
    const read = withRow(record.rows, OnboardingStep.Read, { state: OnboardingRowState.Passed });
    const found: Pick<
      OnboardingRecord,
      'baseSha' | 'sha' | 'draft' | 'variant' | 'reads' | 'fixedComposeName' | 'noApp'
    > = {
      baseSha: sha,
      sha,
      draft: draft.actions,
      variant: draft.variant,
      reads: [...draft.reads],
      fixedComposeName: draft.fixedComposeName,
      noApp: draft.noApp,
    };
    if (draft.noApp) {
      // Nothing to prove and nothing to repair: no card and no notification, only the sentence.
      const facts: OnboardingFact[] = [...draft.facts, { line: NO_APP_SENTENCE, paths: [] }];
      save({
        ...record,
        ...found,
        state: OnboardingState.NoApp,
        endedAt: ended,
        facts,
        rows: read.map((row) =>
          row.step === OnboardingStep.Read ? row : { ...row, state: OnboardingRowState.Skipped },
        ),
      });
      return;
    }
    // The proof of the draft is not built yet: the run stops at the copy and says so.
    save({
      ...record,
      ...found,
      state: OnboardingState.Failed,
      endedAt: ended,
      facts: [...draft.facts],
      rows: read.map((row) =>
        row.step === OnboardingStep.Copy
          ? { ...row, state: OnboardingRowState.Failed, startedAt: ended }
          : row.step === OnboardingStep.Read
            ? row
            : { ...row, state: OnboardingRowState.Skipped },
      ),
      failure: {
        step: OnboardingStep.Copy,
        sentence: NOT_PROVED_SENTENCE,
        tail: '',
        repairBlocked: null,
      },
    });
  }

  /** Ends a run Notice could not finish, with the sentence at its Read row. */
  function failRead(projectId: ProjectId, error: unknown): void {
    const record = readRecord(deps.state.db, projectId);
    if (record === null || !IN_FLIGHT.includes(record.state)) return;
    const reason = error instanceof Error ? error.message : String(error);
    save({
      ...record,
      state: OnboardingState.Failed,
      endedAt: now(),
      rows: withRow(record.rows, OnboardingStep.Read, { state: OnboardingRowState.Failed }),
      failure: {
        step: OnboardingStep.Read,
        sentence: maskedProse(`10db could not read the repository: ${reason}`),
        tail: '',
        repairBlocked: null,
      },
    });
  }

  function run(projectId: ProjectId): void {
    const controller = new AbortController();
    const entry: Live = { controller, done: Promise.resolve() };
    entry.done = notice(projectId, controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        deps.logger.warn({ err: error, projectId }, 'onboarding could not read the repository');
        try {
          failRead(projectId, error);
        } catch (writeError) {
          deps.logger.warn(
            { err: writeError, projectId },
            'onboarding could not record its failure',
          );
        }
      })
      .finally(() => {
        if (live.get(projectId) === entry) live.delete(projectId);
      });
    live.set(projectId, entry);
  }

  return {
    start(projectId, why, options) {
      const found = readRecord(deps.state.db, projectId);
      if (found !== null && live.has(projectId) && IN_FLIGHT.includes(found.state)) {
        if (options.repair && !found.repairAllowed) save({ ...found, repairAllowed: true });
        return runDto(readRecord(deps.state.db, projectId) ?? found, deps.clock.now());
      }
      const started = now();
      const record: OnboardingRecord = {
        projectId,
        state: OnboardingState.Noticing,
        why,
        attempt: (found?.attempt ?? 0) + 1,
        background: false,
        repairAllowed: options.repair,
        startedAt: started,
        endedAt: null,
        baseSha: null,
        sha: null,
        facts: [],
        rows: initialRows(started),
        draft: {},
        branchChanges: [],
        variant: null,
        proof: null,
        failure: null,
        repair: null,
        commit: null,
        wait: null,
        reads: [],
        fixedComposeName: null,
        noApp: false,
      };
      save(record);
      run(projectId);
      return runDto(record, deps.clock.now());
    },
    background(projectId) {
      const found = readRecord(deps.state.db, projectId);
      if (found === null || !live.has(projectId) || found.background) return;
      save({ ...found, background: true });
    },
    get(projectId) {
      const found = readRecord(deps.state.db, projectId);
      return found === null ? null : runDto(found, deps.clock.now());
    },
    statuses() {
      return listActiveProjects(deps.state.db).map((project) => ({
        projectId: project.id,
        running: live.has(project.id),
        state: readRecord(deps.state.db, project.id)?.state ?? null,
        health: readAppPreviewHealth(deps.state.db, project.id).state,
      }));
    },
    async stop() {
      const running = [...live.values()];
      for (const entry of running) entry.controller.abort();
      await Promise.all(running.map((entry) => entry.done));
    },
  };
}
