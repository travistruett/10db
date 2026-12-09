import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import {
  AppTargetKind,
  AppPreviewHealthState,
  ConflictError,
  NotFoundError,
  OnboardingCommitKind,
  OnboardingRowState,
  OnboardingState,
  OnboardingStep,
  OnboardingWhy,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  parseProjectFile,
  type AppTarget,
  type OnboardingCommit,
  type OnboardingFact,
  type OnboardingRunDto,
  type ProjectFileActions,
  type ProjectAppStatusDto,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { getProject, listActiveProjects } from '@10db/db';
import { readAppPreviewHealth } from '../app-preview-health';
import type { AppRuntime } from '../app-runtime';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { Git } from '../git';
import type { Logger } from '../log';
import { githubRepoOf, PrState } from '../github';
import { loginOutputTail, maskedProse } from '../pictures';
import {
  abandonDraftCommit,
  draftFileText,
  keepDraftRef,
  makeDraftCommit,
  onboardingRef,
} from './branch';
import { commitOnboarding, type CommitDeps } from './commit';
import { draftProjectFile } from './draft-rule';
import type { Prover, RowUpdate } from './prove';
import { readRepoFacts } from './repo-facts';
import {
  initialRows,
  deleteRecord,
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
    | 'remoteTrackingCommit'
    | 'branchTip'
    | 'remoteUrl'
    | 'fileAt'
    | 'filesAt'
    | 'fileCommit'
    | 'keepRef'
    | 'keptRefs'
    | 'commitAt'
    | 'deleteKeptRef'
  > &
    CommitDeps['git'];
  /** What Commit reaches origin and the folder through. */
  readonly delivery: Pick<CommitDeps, 'gh' | 'folderHold' | 'networkEnv' | 'limits'>;
  /** Told when the proposal's pull request was closed unmerged: the Inbox item says so. */
  readonly pullRequestClosed?: ((projectId: ProjectId, run: OnboardingRunDto) => void) | undefined;
  readonly clock: Clock;
  readonly logger: Pick<Logger, 'warn'>;
  readonly dataDir: string;
  readonly prover: Prover;
  readonly runtime: Pick<AppRuntime, 'stop' | 'retire'>;
  /** The setup session of a run being repaired; absent until repairs exist. */
  readonly repair?: { end(taskId: TaskId): Promise<void> } | undefined;
  /** Told when a run ends (its record), or is forgotten (null): what the Inbox card and notifications follow. */
  readonly ended?: ((projectId: ProjectId, run: OnboardingRunDto | null) => void) | undefined;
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
  /** Starts the next attempt of a run that failed or was stopped; a run in flight refuses with a conflict. */
  retry(projectId: ProjectId): OnboardingRunDto;
  /** The builder closed a proved run's Inbox item without committing; the run stays proved. */
  notNow(projectId: ProjectId): void;
  /** Stops a run that is noticing, proving or repairing: its copy is torn down and the run ends failed. */
  halt(projectId: ProjectId): Promise<OnboardingRunDto | null>;
  /** Stops another copy's app so the proof's wait can go on; one that refuses to stop is left running. */
  speedUp(projectId: ProjectId, stops: AppTarget): Promise<void>;
  get(projectId: ProjectId): OnboardingRunDto | null;
  statuses(): readonly ProjectAppStatusDto[];
  /** Whether a pass can take pictures: an effective 10db.json or a working health, and no failed run. */
  isWorkedOut(projectId: ProjectId): boolean;
  /** The draft a pass may use before the builder commits it: a proved run whose branch changes 10db.json alone. */
  passDraft(projectId: ProjectId): ProjectFileActions | null;
  /**
   * Commits the proved draft as the project's 10db.json (a pull request, or a landing in the folder); a second call
   * joins the first. Throws a ConflictError saying why when it refuses.
   */
  commit(projectId: ProjectId, signal: AbortSignal): Promise<OnboardingRunDto>;
  /** The file the builder's commit proposes while the base has none; null when no commit is waiting on the base. */
  proposal(projectId: ProjectId): CommittedProposal | null;
  /** The commit 10db landed in the folder for the builder's Commit; null when there is none. */
  landedCommit(projectId: ProjectId): string | null;
  /** Called by the 10db.json refresh: the base's file changed, or base moved over these paths. */
  baseRead(
    projectId: ProjectId,
    change: { readonly fileChanged: boolean; readonly paths: readonly string[] },
  ): void;
  /** Reads the proposal's pull request: merged, or closed unmerged. Run by the minute sweep. */
  watchCommit(projectId: ProjectId, signal: AbortSignal): Promise<void>;
  /** The proof's picture; null when there is none. */
  picture(projectId: ProjectId): Uint8Array | null;
  /** The draft as the file it would make, and what it changes of the base's; null when there is no draft. */
  file(projectId: ProjectId): Promise<{ readonly text: string; readonly diff: string } | null>;
  /** The masked last lines of the log of what runs now; empty when nothing logs. */
  log(projectId: ProjectId): string;
  /** A project is archived or deleted: its run, copy, picture and record go, and the draft's tip is kept. */
  forget(projectId: ProjectId): Promise<void>;
  /** Picks up what a dead daemon left, once the runtime has swept its copies. */
  recover(): Promise<void>;
  /** Aborts every run in flight and waits for each to stop. */
  stop(): Promise<void>;
}

/** The commit that waits on the base to hold 10db.json, as the refresh lays it over Settings. */
export interface CommittedProposal {
  readonly actions: ProjectFileActions;
  readonly sha: string;
  readonly url: string | null;
  readonly onlyFile: boolean;
  /** Copies may run it before it reaches the base: it changes nothing else, or it is landed in the folder. */
  readonly usable: boolean;
}

/** Said when nothing in the repository serves pages, so nothing is proved. */
export const NO_APP_SENTENCE =
  '10db found nothing here that serves pages, so pictures are off. Settings › App Preview can name a start command.';
/** The one sentence a stopped run leaves at the row it was on. */
export const STOPPED_SENTENCE = 'You stopped it. Try Again starts over.';
/** The sentence of a run a restarted daemon found mid-repair, before a setup session can be re-attached. */
export const RESTARTED_REPAIRING_SENTENCE =
  '10db restarted while a setup session was working. Try Again starts over.';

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
  /** The log of the setup action or start now running; in memory only. */
  logPath: string | null;
}

/** The last non-empty line of a log, masked; empty when it cannot be read. */
function lastLineOf(path: string | null): string {
  if (path === null) return '';
  try {
    const text = readFileSync(path, 'utf8').slice(-4096);
    const line = text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '')
      .at(-1);
    return line === undefined ? '' : maskedProse(line).slice(0, 300);
  } catch {
    return '';
  }
}

export function createOnboarding(deps: OnboardingDeps): Onboarding {
  const live = new Map<ProjectId, Live>();
  const committing = new Map<ProjectId, Promise<OnboardingRunDto>>();
  const stopping = new AbortController();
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
      'baseSha' | 'sha' | 'draft' | 'profile' | 'variant' | 'reads' | 'fixedComposeName' | 'noApp'
    > = {
      baseSha: sha,
      sha,
      draft: draft.actions,
      profile: draft.profile,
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
      const settled = readRecord(deps.state.db, projectId);
      if (settled !== null) deps.ended?.(projectId, runDto(settled, deps.clock.now()));
      return;
    }
    // The proof follows at once: the Copy row is the one running.
    save({
      ...record,
      ...found,
      state: OnboardingState.Proving,
      facts: [...draft.facts],
      rows: withRow(read, OnboardingStep.Copy, {
        state: OnboardingRowState.Running,
        startedAt: ended,
      }),
    });
    await prove(projectId, signal);
  }

  /** Applies one row's change from the proof to the stored run. */
  function applyRow(projectId: ProjectId, update: RowUpdate): void {
    const record = readRecord(deps.state.db, projectId);
    if (record === null || record.state !== OnboardingState.Proving) return;
    save({
      ...record,
      rows: record.rows.map((row) =>
        row.step === update.step
          ? {
              ...row,
              state: update.state,
              startedAt: update.startedAt ?? row.startedAt,
              lastLine: update.lastLine === '' ? row.lastLine : update.lastLine,
            }
          : row,
      ),
    });
  }

  /** Writes the proof's picture, readable by this user only. */
  function writePicture(projectId: ProjectId, png: Uint8Array): void {
    const dir = join(deps.dataDir, 'onboarding', projectId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, 'proof.png');
    rmSync(path, { force: true });
    writeFileSync(path, png, { flag: 'wx', mode: 0o600 });
    chmodSync(path, 0o600);
  }

  const picturePath = (projectId: ProjectId): string =>
    join(deps.dataDir, 'onboarding', projectId, 'proof.png');

  /** Proves the stored draft in a copy, and records how it came out. */
  async function prove(projectId: ProjectId, signal: AbortSignal): Promise<void> {
    const record = readRecord(deps.state.db, projectId);
    if (record === null || record.sha === null) return;
    const project = getProject(deps.state.db, projectId);
    const entry = live.get(projectId);
    const result = await deps.prover.prove(
      {
        project,
        sha: record.sha,
        file: record.draft,
        profile: record.profile,
        variant: record.variant,
        fixedComposeName: record.fixedComposeName,
        background: () => readRecord(deps.state.db, projectId)?.background ?? false,
        onRow: (update) => {
          applyRow(projectId, update);
        },
        onWait: (wait) => {
          const current = readRecord(deps.state.db, projectId);
          if (current !== null && current.state === OnboardingState.Proving)
            save({ ...current, wait });
        },
        onLog: (path) => {
          if (entry !== undefined) entry.logPath = path;
        },
      },
      signal,
    );
    signal.throwIfAborted();
    const current = readRecord(deps.state.db, projectId);
    if (current === null || current.state !== OnboardingState.Proving) return;
    const ended = now();
    if (!result.ok) {
      save({
        ...current,
        state: OnboardingState.Failed,
        endedAt: ended,
        wait: null,
        failure: result.failure,
        tookOver: result.tookOver,
      });
      deps.ended?.(
        projectId,
        runDto(readRecord(deps.state.db, projectId) ?? current, deps.clock.now()),
      );
      return;
    }
    // The record first, then the picture, then the ref: a daemon that dies between them is put right by
    // `recover`, which keeps the ref again from the record.
    const made = await makeDraftCommit(deps.git, project.repoPath, record.sha, record.draft);
    const unchanged = !made.changed;
    save({
      ...current,
      state: unchanged ? OnboardingState.Committed : OnboardingState.Proved,
      endedAt: ended,
      wait: null,
      failure: null,
      proof: result.proof,
      tip: made.tip,
      branchChanges: made.changed ? [PROJECT_FILE_NAME] : [],
      commit: unchanged
        ? { kind: OnboardingCommitKind.Folder, url: null, sha: made.tip, at: ended, merged: true }
        : null,
    });
    writePicture(projectId, result.picture);
    if (made.changed) await keepDraftRef(deps.git, project.repoPath, projectId, made.tip);
    // A draft the base's own file now equals leaves no earlier attempt's ref standing as the project's proposal.
    else await abandonDraftCommit(deps.git, project.repoPath, projectId, record.attempt);
    deps.ended?.(
      projectId,
      runDto(readRecord(deps.state.db, projectId) ?? current, deps.clock.now()),
    );
  }

  /** Ends a run that could not go on, with the sentence at the row it was on. */
  function failRun(projectId: ProjectId, error: unknown): void {
    const record = readRecord(deps.state.db, projectId);
    if (record === null || !IN_FLIGHT.includes(record.state)) return;
    const reason = error instanceof Error ? error.message : String(error);
    const step =
      record.rows.find((row) => row.state === OnboardingRowState.Running)?.step ??
      OnboardingStep.Read;
    save({
      ...record,
      state: OnboardingState.Failed,
      endedAt: now(),
      wait: null,
      rows: withRow(record.rows, step, { state: OnboardingRowState.Failed }),
      failure: {
        step,
        sentence: maskedProse(
          step === OnboardingStep.Read ? `10db could not read the repository: ${reason}` : reason,
        ),
        tail: '',
        repairBlocked: null,
      },
    });
  }

  /** The run's work, from Notice or, for a run a restarted daemon picks up, from the proof. */
  function run(projectId: ProjectId, from: 'notice' | 'prove'): void {
    const controller = new AbortController();
    const entry: Live = { controller, done: Promise.resolve(), logPath: null };
    const work = from === 'notice' ? notice : prove;
    // Registered before the work starts, so the proof finds its entry for the log.
    live.set(projectId, entry);
    entry.done = work(projectId, controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        deps.logger.warn({ err: error, projectId }, 'onboarding could not finish a run');
        try {
          failRun(projectId, error);
          const failed = readRecord(deps.state.db, projectId);
          if (failed !== null) deps.ended?.(projectId, runDto(failed, deps.clock.now()));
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
  }

  /** Ends the run in flight and waits for its work, and its copy, to be gone. */
  async function abortRun(projectId: ProjectId): Promise<Live | undefined> {
    const entry = live.get(projectId);
    if (entry === undefined) return undefined;
    entry.controller.abort();
    await entry.done;
    return entry;
  }

  const targetOf = (record: OnboardingRecord): AppTarget | null =>
    record.sha === null
      ? null
      : {
          kind: AppTargetKind.Onboarding,
          projectId: record.projectId,
          sha: record.sha,
          file: record.draft,
          ...(record.profile === null ? {} : { profile: record.profile }),
        };

  const lineOf = (text: string): string =>
    text
      .split('\n')
      .filter((l) => l.trim() !== '')
      .join('\n');

  /** A line diff of two texts: lines only one has, the base's marked `-` and the draft's `+`. */
  function simpleDiff(base: string, draft: string): string {
    const before = base.split('\n');
    const after = draft.split('\n');
    const had = new Set(before);
    const has = new Set(after);
    return [
      ...before.filter((line) => !has.has(line)).map((line) => `- ${line}`),
      ...after.filter((line) => !had.has(line)).map((line) => `+ ${line}`),
    ].join('\n');
  }

  const commitDeps: CommitDeps = {
    state: deps.state,
    git: deps.git,
    clock: deps.clock,
    dataDir: deps.dataDir,
    ...deps.delivery,
  };

  /** Records a finished commit and tells whoever follows the run's end. */
  function recordCommit(projectId: ProjectId, commit: OnboardingCommit): OnboardingRunDto {
    const current = readRecord(deps.state.db, projectId);
    if (current === null) throw new ConflictError('The run is gone.');
    save({
      ...current,
      state: OnboardingState.Committed,
      commit,
      pending: null,
      closedSha: null,
      failure: null,
      endedAt: current.endedAt ?? commit.at,
    });
    const run = runDto(readRecord(deps.state.db, projectId) ?? current, deps.clock.now());
    deps.ended?.(projectId, run);
    return run;
  }

  /** The commit Notice reads of the base, as the 10db.json read it. */
  async function baseFile(projectId: ProjectId): Promise<{ sha: string; text: string | null }> {
    const project = getProject(deps.state.db, projectId);
    const sha = await baseCommit(projectId);
    const file = await deps.git.fileAt(
      project.repoPath,
      sha,
      PROJECT_FILE_NAME,
      PROJECT_FILE_MAX_BYTES,
    );
    return { sha, text: file.kind === 'file' ? file.text : null };
  }

  /** What the base now says to the run: its file holds the draft (merged), or another file, or a path it reads moved. */
  async function readBase(
    projectId: ProjectId,
    paths: readonly string[],
    fileChanged: boolean,
  ): Promise<void> {
    const record = readRecord(deps.state.db, projectId);
    if (
      record === null ||
      live.has(projectId) ||
      committing.has(projectId) ||
      IN_FLIGHT.includes(record.state)
    )
      return;
    if (fileChanged) {
      const base = await baseFile(projectId);
      if (base.text === null) return;
      const parsed = parseProjectFile(base.text);
      const waiting = record.commit !== null && !record.commit.merged;
      if (
        parsed.problem === null &&
        Object.keys(record.draft).length > 0 &&
        isDeepStrictEqual(parsed.actions, record.draft)
      ) {
        if (record.state === OnboardingState.Proved || waiting)
          recordCommit(projectId, {
            kind: record.commit?.kind ?? OnboardingCommitKind.Folder,
            url: record.commit?.url ?? null,
            sha: record.commit?.sha ?? base.sha,
            at: now(),
            merged: true,
          });
        return;
      }
      // Another file is the base's, and a base the run has not seen: it wins, the commit waiting on it is
      // dropped with the run, and the app is proved again in the background.
      if (record.baseSha !== base.sha && record.state !== OnboardingState.NoApp) {
        api.start(projectId, OnboardingWhy.FileChanged, { repair: false });
        api.background(projectId);
      }
      return;
    }
    const reads = new Set(record.reads);
    if (
      record.state === OnboardingState.Committed &&
      record.commit?.merged === true &&
      paths.some((path) => reads.has(path))
    ) {
      api.start(projectId, OnboardingWhy.BaseMoved, { repair: false });
      api.background(projectId);
    }
  }

  const api: Onboarding = {
    start(projectId, why, options) {
      if (committing.has(projectId)) throw new ConflictError('10db.json is being committed.');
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
        profile: null,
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
        tip: null,
        tookOver: false,
        notNow: false,
        pending: null,
        // A branch an earlier commit left on origin is still 10db's: the next push leases its tip.
        closedSha: found?.commit?.sha ?? found?.closedSha ?? null,
      };
      // The last proof's picture is not this run's.
      rmSync(picturePath(projectId), { force: true });
      save(record);
      run(projectId, 'notice');
      return runDto(record, deps.clock.now());
    },
    background(projectId) {
      const found = readRecord(deps.state.db, projectId);
      if (found === null || !live.has(projectId) || found.background) return;
      save({ ...found, background: true });
    },
    notNow(projectId) {
      const found = readRecord(deps.state.db, projectId);
      if (found?.state !== OnboardingState.Proved || found.notNow) return;
      save({ ...found, notNow: true });
    },
    retry(projectId) {
      const found = readRecord(deps.state.db, projectId);
      if (found !== null && live.has(projectId) && IN_FLIGHT.includes(found.state))
        throw new ConflictError('it is running');
      return api.start(projectId, found?.why ?? OnboardingWhy.WorkItOut, {
        repair: found?.repairAllowed ?? false,
      });
    },
    async halt(projectId) {
      const found = readRecord(deps.state.db, projectId);
      if (found === null || !IN_FLIGHT.includes(found.state)) return null;
      if (found.state === OnboardingState.Repairing && found.repair !== null)
        await deps.repair?.end(found.repair.taskId);
      const entry = await abortRun(projectId);
      const target = targetOf(found);
      if (entry !== undefined && target !== null) await deps.runtime.retire(target);
      const stopped = readRecord(deps.state.db, projectId);
      if (stopped === null || !IN_FLIGHT.includes(stopped.state)) return null;
      const step =
        stopped.rows.find((row) => row.state === OnboardingRowState.Running)?.step ??
        OnboardingStep.Read;
      save({
        ...stopped,
        state: OnboardingState.Failed,
        endedAt: now(),
        wait: null,
        repair: null,
        rows: stopped.rows.map((row) =>
          row.step === step
            ? { ...row, state: OnboardingRowState.Failed }
            : row.state === OnboardingRowState.Waiting || row.state === OnboardingRowState.Running
              ? { ...row, state: OnboardingRowState.Skipped }
              : row,
        ),
        failure: { step, sentence: STOPPED_SENTENCE, tail: '', repairBlocked: null },
      });
      const ended = runDto(readRecord(deps.state.db, projectId) ?? stopped, deps.clock.now());
      deps.ended?.(projectId, ended);
      return ended;
    },
    async speedUp(projectId, stops) {
      const found = readRecord(deps.state.db, projectId);
      // Only a proof that is waiting for room offers an app to stop.
      if (found === null || found.wait === null) return;
      await deps.runtime.stop(stops);
    },
    get(projectId) {
      const found = readRecord(deps.state.db, projectId);
      if (found === null) return null;
      const dto = runDto(found, deps.clock.now());
      const line = lastLineOf(live.get(projectId)?.logPath ?? null);
      return {
        ...dto,
        rows: dto.rows.map((row) =>
          row.state === OnboardingRowState.Running && line !== ''
            ? { ...row, lastLine: line }
            : row,
        ),
      };
    },
    statuses() {
      return listActiveProjects(deps.state.db).map((project) => ({
        projectId: project.id,
        running: live.has(project.id),
        state: readRecord(deps.state.db, project.id)?.state ?? null,
        health: readAppPreviewHealth(deps.state.db, project.id).state,
      }));
    },
    isWorkedOut(projectId) {
      const record = readRecord(deps.state.db, projectId);
      if (record?.state === OnboardingState.Proved || record?.state === OnboardingState.Committed)
        return true;
      if (record !== null && IN_FLIGHT.includes(record.state)) return false;
      if (record?.state === OnboardingState.Failed || record?.state === OnboardingState.NoApp)
        return false;
      const project = getProject(deps.state.db, projectId);
      const health = readAppPreviewHealth(deps.state.db, projectId).state;
      // A project that works today, with no run, counts as worked out.
      if (health === AppPreviewHealthState.Working) return true;
      return (
        project.repoFile != null &&
        project.repoFile.problem === null &&
        health !== AppPreviewHealthState.Failing
      );
    },
    passDraft(projectId) {
      const record = readRecord(deps.state.db, projectId);
      if (record?.state !== OnboardingState.Proved) return null;
      const onlyFile =
        record.branchChanges.length === 1 && record.branchChanges[0] === PROJECT_FILE_NAME;
      return onlyFile ? record.draft : null;
    },
    // The work runs on the daemon's own signal: a window that closes mid-push does not cut it off.
    commit(projectId) {
      const joined = committing.get(projectId);
      if (joined !== undefined) return joined;
      const found = readRecord(deps.state.db, projectId);
      if (found === null) return Promise.reject(new NotFoundError('onboarding run', projectId));
      if (live.has(projectId) && IN_FLIGHT.includes(found.state))
        return Promise.reject(new ConflictError('It is being proved again.'));
      const work = (async () => {
        const project = getProject(deps.state.db, projectId);
        const commit = await commitOnboarding(
          commitDeps,
          project,
          runDto(found, deps.clock.now()),
          stopping.signal,
        );
        return recordCommit(projectId, commit);
      })().finally(() => {
        committing.delete(projectId);
      });
      committing.set(projectId, work);
      return work;
    },
    proposal(projectId) {
      const record = readRecord(deps.state.db, projectId);
      if (record?.state !== OnboardingState.Committed || record.commit === null) return null;
      if (record.commit.merged) return null;
      const onlyFile =
        record.branchChanges.length === 1 && record.branchChanges[0] === PROJECT_FILE_NAME;
      return {
        actions: record.draft,
        sha: record.commit.sha,
        url: record.commit.url,
        onlyFile,
        usable: onlyFile || record.commit.kind === OnboardingCommitKind.Folder,
      };
    },
    landedCommit(projectId) {
      const commit = readRecord(deps.state.db, projectId)?.commit;
      return commit?.kind === OnboardingCommitKind.Folder ? commit.sha : null;
    },
    baseRead(projectId, change) {
      readBase(projectId, change.paths, change.fileChanged).catch((error: unknown) => {
        deps.logger.warn({ err: error, projectId }, 'onboarding could not read the base');
      });
    },
    async watchCommit(projectId, signal) {
      const record = readRecord(deps.state.db, projectId);
      if (
        record?.state !== OnboardingState.Committed ||
        record.commit?.kind !== OnboardingCommitKind.PullRequest ||
        record.commit.merged ||
        record.commit.url === null
      )
        return;
      const project = getProject(deps.state.db, projectId);
      const slug = githubRepoOf(await deps.git.pinnedPushUrl(project.repoPath));
      if (slug === null) return;
      const net = {
        env: deps.delivery.networkEnv(),
        timeoutMs: deps.delivery.limits.networkTimeoutMs,
        signal,
      };
      const pr = await deps.delivery.gh.prView({ repo: slug, ref: record.commit.url }, net);
      if (pr === null || pr.state === PrState.Open) return;
      const current = readRecord(deps.state.db, projectId);
      if (current?.commit === null || current?.commit.url !== record.commit.url) return;
      if (pr.state === PrState.Merged) {
        // The proposal stays laid over until the base read holds the file: the base is fetched, then read.
        await deps.git.fetch(project.repoPath, project.baseBranch, net);
        await readBase(projectId, [], true);
        return;
      }
      // Closed unmerged: the proposal is dropped, the run goes back to proved, and the branch's tip is kept so the
      // next Commit leases it.
      save({
        ...current,
        state: OnboardingState.Proved,
        commit: null,
        closedSha: current.commit.sha,
        notNow: false,
      });
      deps.pullRequestClosed?.(
        projectId,
        runDto(readRecord(deps.state.db, projectId) ?? current, deps.clock.now()),
      );
    },
    picture(projectId) {
      const path = picturePath(projectId);
      if (!existsSync(path) || statSync(path).size === 0) return null;
      return new Uint8Array(readFileSync(path));
    },
    async file(projectId) {
      const record = readRecord(deps.state.db, projectId);
      if (record === null || record.sha === null || Object.keys(record.draft).length === 0)
        return null;
      const text = draftFileText(record.draft);
      const project = getProject(deps.state.db, projectId);
      const base = await deps.git.fileAt(
        project.repoPath,
        record.sha,
        PROJECT_FILE_NAME,
        PROJECT_FILE_MAX_BYTES,
      );
      return { text, diff: simpleDiff(base.kind === 'file' ? base.text : '', text) };
    },
    log(projectId) {
      const path = live.get(projectId)?.logPath ?? null;
      if (path === null) return '';
      try {
        return maskedProse(loginOutputTail(lineOf(readFileSync(path, 'utf8'))));
      } catch {
        return '';
      }
    },
    async forget(projectId) {
      const record = readRecord(deps.state.db, projectId);
      if (record?.state === OnboardingState.Repairing && record.repair !== null)
        await deps.repair?.end(record.repair.taskId);
      await abortRun(projectId);
      const target = record === null ? null : targetOf(record);
      if (target !== null) await deps.runtime.retire(target);
      try {
        const project = getProject(deps.state.db, projectId);
        await abandonDraftCommit(deps.git, project.repoPath, projectId, record?.attempt ?? 1);
      } catch (error) {
        deps.logger.warn({ err: error, projectId }, 'onboarding could not keep a removed draft');
      }
      await rm(join(deps.dataDir, 'onboarding', projectId), { recursive: true, force: true });
      deps.state.write((ctx) => {
        deleteRecord(ctx, projectId);
      });
      deps.ended?.(projectId, null);
    },
    async recover() {
      for (const project of listActiveProjects(deps.state.db)) {
        const record = readRecord(deps.state.db, project.id);
        if (record === null || live.has(project.id)) continue;
        try {
          switch (record.state) {
            case OnboardingState.Noticing:
              run(project.id, 'notice');
              break;
            case OnboardingState.Proving: {
              const rows = record.rows.map((row) =>
                row.step === OnboardingStep.Read || row.state === OnboardingRowState.Skipped
                  ? row
                  : {
                      ...row,
                      state:
                        row.step === OnboardingStep.Copy
                          ? OnboardingRowState.Running
                          : OnboardingRowState.Waiting,
                      startedAt: row.step === OnboardingStep.Copy ? now() : null,
                      lastLine: row.step === OnboardingStep.Copy ? '10db restarted' : '',
                    },
              );
              save({ ...record, rows, wait: null });
              run(project.id, 'prove');
              break;
            }
            case OnboardingState.Repairing:
              // Re-attaching a setup session belongs to Repair; until it can, the run ends as it was left.
              failRun(project.id, new Error(RESTARTED_REPAIRING_SENTENCE));
              break;
            case OnboardingState.Proved:
              // A commit the builder asked for and a restart cut off goes on: it finds what the first try made.
              if (record.pending !== null)
                api.commit(project.id, stopping.signal).catch((error: unknown) => {
                  deps.logger.warn(
                    { err: error, projectId: project.id },
                    'onboarding could not finish a commit',
                  );
                });
              if (record.tip !== null && record.tip !== record.baseSha) {
                const kept = await deps.git.keptRefs(project.repoPath, onboardingRef(project.id));
                if (kept.length === 0)
                  await keepDraftRef(deps.git, project.repoPath, project.id, record.tip);
              }
              break;
            case OnboardingState.Committed:
              // A commit that merged while the daemon was down is found by reading the base once.
              if (record.commit !== null && !record.commit.merged)
                await readBase(project.id, [], true);
              break;
            case OnboardingState.Failed:
            case OnboardingState.NoApp:
              break;
          }
        } catch (error) {
          deps.logger.warn(
            { err: error, projectId: project.id },
            'onboarding could not recover a run',
          );
        }
      }
    },
    async stop() {
      stopping.abort();
      const running = [...live.values()];
      for (const entry of running) entry.controller.abort();
      await Promise.all(running.map((entry) => entry.done));
    },
  };
  return api;
}
