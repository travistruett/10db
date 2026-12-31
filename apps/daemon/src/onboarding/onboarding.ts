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
  copyStartCommand,
  OnboardingStep,
  OnboardingStopReason,
  OnboardingWhy,
  RunHostReason,
  type RunHost,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  TaskStatus,
  isTerminal,
  parseProjectFile,
  type AppTarget,
  type OnboardingCommit,
  type OnboardingFact,
  type OnboardingFailure,
  type OnboardingRunDto,
  type ProjectFileActions,
  type ProjectFileSnapshot,
  type ProjectAppStatusDto,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  autoEnableDocker,
  getBatch,
  getProject,
  getTask,
  insertTask,
  latestWorkstreamOf,
  listActiveProjects,
  onboardingProjectOf,
  openOnboardingTasks,
} from '@10db/db';
import { readAppPreviewHealth } from '../app-preview-health';
import type { AppRuntime, AppWait } from '../app-runtime';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { Git } from '../git';
import type { Logger } from '../log';
import { githubRepoOf, PrState } from '../github';
import { loginOutputTail, maskedProse } from '../pictures';
import { PROPOSAL_BRANCH, withDraftFile, type ProjectFileProof } from '../project-file';
import {
  abandonDraftCommit,
  draftFileText,
  keepDraftRef,
  makeDraftCommit,
  onboardingRef,
} from './branch';
import { keepSetupHosts } from '../permissions';
import { baseCommitOf } from './base-commit';
import { commitOnboarding, onlyTheFile, type CommitDeps } from './commit';
import { openedTask, REPAIR_BRANCH } from './brief';
import { draftProjectFile, type Draft } from './draft-rule';
import type { Proved, Prover, RowUpdate } from './prove';
import type { Repair } from './repair';
import { checkLane, type CannotWorkOutInput, type OnboardingToolHost } from './repair-tools';
import { readRepoFacts } from './repo-facts';
import {
  initialRows,
  isWorking,
  deleteRecord,
  readRecord,
  runDto,
  wasSetUp,
  withRow,
  writeRecord,
  type OnboardingRecord,
  type RecordRow,
} from './run-record';

// One run per project: Notice reads the repository at its base and drafts what 10db would run; the proof of
// that draft in a throwaway copy follows it. Every start goes through `start`, which joins a run in flight.

export interface OnboardingDeps {
  readonly state: Pick<StateStore, 'db' | 'write'>;
  readonly git: Pick<
    Git,
    | 'remoteUrl'
    | 'filesAt'
    | 'keepRef'
    | 'keptRefs'
    | 'commitAt'
    | 'deleteKeptRef'
    | 'head'
    | 'changedPaths'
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
  /** The setup session of a run being repaired; absent, a failed proof is never repaired. */
  readonly repair?: Repair | undefined;
  /** Told when a run ends (its record), or is forgotten (null): what the Inbox card and notifications follow. */
  readonly ended?: ((projectId: ProjectId, run: OnboardingRunDto | null) => void) | undefined;
}

export interface Onboarding extends OnboardingToolHost {
  /** Starts the project's run, or joins the one in flight (setting repairAllowed when `repair`). */
  start(
    projectId: ProjectId,
    why: OnboardingWhy,
    options: { readonly repair: boolean },
  ): OnboardingRunDto;
  /** Makes a Board task of the run's failure, with its brief and log in the description; the run is left as it is. */
  openAsTask(projectId: ProjectId): TaskId;
  /** Lets the run finish without the window: it keeps going, and its end reaches the sidebar and the Inbox. */
  background(projectId: ProjectId): void;
  /** Whether the project's run is in flight: noticing, proving or repairing. */
  inFlight(projectId: ProjectId): boolean;
  /** Starts the next attempt of a run that failed or was stopped; a run in flight refuses with a conflict. */
  retry(projectId: ProjectId): OnboardingRunDto;
  /** The builder closed a proved run's Inbox item without committing; the run stays proved. */
  notNow(projectId: ProjectId): void;
  /** Stops a run that is noticing, proving or repairing: its copy is torn down and the run ends failed. */
  halt(projectId: ProjectId): Promise<OnboardingRunDto | null>;
  /** Stops another copy's app so the proof's wait can go on; one that refuses to stop is left running. */
  speedUp(projectId: ProjectId, stops: AppTarget): Promise<void>;
  /** Starts the app of a proof that waits for room with the room there is; nothing for one that does not wait. */
  startAnyway(projectId: ProjectId): void;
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
  /**
   * The builder's Keep on a run that proved without changing anything (so it had no Commit to ride on): the hosts
   * the judge cleared become the project's rules with source `setup`. Throws a ConflictError when the run isn't
   * such a run.
   */
  keepJudgedHosts(projectId: ProjectId): OnboardingRunDto;
  /** The file the builder's commit proposes while the base has none; null when no commit is waiting on the base. */
  proposal(projectId: ProjectId): CommittedProposal | null;
  /** What the run says of a file's commands: when it proved them, or that a copy of them is unsafe. */
  fileProof(
    projectId: ProjectId,
    file: Pick<ProjectFileSnapshot, 'actions' | 'copy'>,
  ): ProjectFileProof;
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
const STOPPED_SENTENCE = 'You stopped it. Try Again starts over.';

const IN_FLIGHT: readonly OnboardingState[] = [
  OnboardingState.Noticing,
  OnboardingState.Proving,
  OnboardingState.Repairing,
];

/** How a repair session's tool ended it. */
type LaneEnd =
  | { readonly kind: 'proved' }
  | {
      readonly kind: 'cannot';
      readonly words: string;
      readonly headline: string;
      readonly decide: string | null;
    };

/** Said to a repair session whose run is over, whatever it calls. */
const LANE_ENDED_WORDS = 'The setup this session was part of has ended, so nothing was taken.';
/** The longest `prove_app` waits for a proof before it tells the session to call again. */
const PROVE_WAIT_CAP_MS = 10 * 60_000;
/** What a tool call's own time limit keeps back from the wait, so the answer arrives before it. */
const TOOL_ANSWER_MARGIN_MS = 60_000;
/** Said when a repair session ended without `prove_app` passing or `cannot_work_out` called. */
export const NO_PROOF_SENTENCE = 'The setup session ended without a proof';
export const OUT_OF_TIME_SENTENCE = 'The setup session ran out of time';

const shortSha = (sha: string): string => sha.slice(0, 10);

/** The files the run changed beside `10db.json`. */
const otherChanges = (record: OnboardingRecord): readonly string[] =>
  record.branchChanges.filter((path) => path !== PROJECT_FILE_NAME);

/** The run's commit when it is the file alone, landed in the folder and not pushed; else null. */
function unpushedLanding(record: OnboardingRecord): OnboardingRecord['landed'] {
  const { commit, sha } = record;
  return commit?.kind === OnboardingCommitKind.Folder &&
    !commit.merged &&
    sha !== null &&
    onlyTheFile(record)
    ? { commit, actions: record.draft, sha }
    : null;
}

class BaseUnreadableError extends Error {
  override readonly name = 'BaseUnreadableError';
}

interface Live {
  readonly controller: AbortController;
  done: Promise<void>;
  /** The log of the setup action or start now running; in memory only. */
  logPath: string | null;
  /** Starts the app without the room it waits for; null when it does not wait. */
  startAnyway: (() => void) | null;
}

/** How a proof's wait for room reads on the checklist; `entry` keeps the way to end it. */
function waitOf(entry: Live | undefined, wait: AppWait | null): OnboardingRunDto['wait'] {
  if (entry !== undefined) entry.startAnyway = wait?.startAnyway ?? null;
  return wait === null
    ? null
    : { sentence: `Waiting for room. ${wait.ask.sentence}`, ask: wait.ask };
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
  /** The proof of a repair session's HEAD in flight, by project: a second call for the same HEAD joins it. */
  const laneProofs = new Map<
    ProjectId,
    {
      readonly head: string;
      readonly answer: Promise<string>;
      readonly controller: AbortController;
    }
  >();
  /** Wakes the run waiting on a repair session when one of its tools ends it. */
  const laneEnds = new Map<TaskId, (end: LaneEnd) => void>();

  function save(record: OnboardingRecord): void {
    deps.state.write((ctx) => {
      writeRecord(ctx, record);
    });
  }

  /** The commit Notice reads: origin's base branch, else the local one when there is no origin. */
  async function baseCommit(projectId: ProjectId): Promise<string> {
    const project = getProject(deps.state.db, projectId);
    const commit = await baseCommitOf(deps.git, project);
    if (commit === null)
      throw new BaseUnreadableError(`there is no branch ${project.baseBranch} to read`);
    return commit;
  }

  /** The tip of the repair branch when an earlier session left edits on it that go on from the base. */
  async function repairTip(projectId: ProjectId, base: string): Promise<string | null> {
    const { repoPath } = getProject(deps.state.db, projectId);
    const tip = await deps.git.branchTip(repoPath, REPAIR_BRANCH);
    if (tip === null || tip === base) return null;
    return (await deps.git.isAncestor(repoPath, base, tip)) ? tip : null;
  }

  /** The text of `10db.json` at a commit; null when it holds no such file. */
  async function fileTextAt(repo: string, sha: string): Promise<string | null> {
    const file = await deps.git.fileAt(repo, sha, PROJECT_FILE_NAME, PROJECT_FILE_MAX_BYTES);
    return file.kind === 'file' ? file.text : null;
  }

  /**
   * The landing a run is proving again, while it still stands: the base's own file is as it was when the landing
   * was proved, and the folder's base branch still holds the landed one. Else null, and the base wins.
   */
  async function standingLanding(
    projectId: ProjectId,
    base: string,
  ): Promise<{ readonly actions: ProjectFileActions; readonly text: string } | null> {
    const landed = readRecord(deps.state.db, projectId)?.landed ?? null;
    if (landed === null) return null;
    const { repoPath, baseBranch } = getProject(deps.state.db, projectId);
    const folder = await deps.git.branchTip(repoPath, baseBranch);
    if (folder === null) return null;
    const text = await fileTextAt(repoPath, landed.commit.sha);
    if (text === null || text !== (await fileTextAt(repoPath, folder))) return null;
    const unmoved = (await fileTextAt(repoPath, landed.sha)) === (await fileTextAt(repoPath, base));
    return unmoved ? { actions: landed.actions, text } : null;
  }

  /** The folder's landed commit when `tip` proposes nothing it does not already hold; else null. */
  async function alreadyLanded(
    repo: string,
    landed: OnboardingRecord['landed'],
    tip: string,
    files: readonly string[],
  ): Promise<OnboardingCommit | null> {
    if (landed === null || files.some((file) => file !== PROJECT_FILE_NAME)) return null;
    const proposed = await fileTextAt(repo, tip);
    return proposed === (await fileTextAt(repo, landed.commit.sha)) ? landed.commit : null;
  }

  /** Notice at the base, or at the repair branch's tip when `fromBranch`: a Try Again goes on from the edits. */
  async function notice(
    projectId: ProjectId,
    signal: AbortSignal,
    fromBranch: boolean,
  ): Promise<void> {
    const project = getProject(deps.state.db, projectId);
    const sha = await baseCommit(projectId);
    const tip = fromBranch ? await repairTip(projectId, sha) : null;
    const standing = await standingLanding(projectId, sha);
    // A standing landing is proved again as it is, since the base does not hold its file yet. A repair branch's
    // own file is read from the branch.
    const reused = tip === null ? standing : null;
    const facts = await readRepoFacts({ git: deps.git }, project, tip ?? sha, signal);
    const ruled = draftProjectFile(
      reused === null ? facts : { ...facts, file: parseProjectFile(reused.text) },
    );
    const draft: Draft = reused === null ? ruled : { ...ruled, actions: reused.actions };
    signal.throwIfAborted();
    const record = readRecord(deps.state.db, projectId);
    if (record === null) return;
    const ended = now();
    const read = withRow(record.rows, OnboardingStep.Read, { state: OnboardingRowState.Passed });
    const found: Pick<
      OnboardingRecord,
      | 'baseSha'
      | 'sha'
      | 'tip'
      | 'draft'
      | 'profile'
      | 'variant'
      | 'reads'
      | 'fixedComposeName'
      | 'teardownRisk'
      | 'noApp'
      | 'landed'
    > = {
      baseSha: sha,
      sha,
      // A proof of the branch's edits runs at its tip, and a Commit lands the range from the base.
      tip,
      draft: draft.actions,
      profile: draft.profile,
      variant: draft.variant,
      reads: [...draft.reads],
      fixedComposeName: draft.fixedComposeName,
      teardownRisk: draft.teardownRisk,
      noApp: draft.noApp,
      landed: standing === null ? null : record.landed,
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
    // A compose project needs Docker to start its stack: set up turns it on, unless the builder turned it off.
    // A repair's go-on is not a setup's start, and the base is what decides.
    const dockerTurnedOn =
      !fromBranch &&
      facts.compose.length > 0 &&
      deps.state.write((ctx) => autoEnableDocker(ctx, projectId)) !== null;
    // The proof follows at once: the Copy row is the one running.
    save({
      ...record,
      ...found,
      dockerTurnedOn: record.dockerTurnedOn || dockerTurnedOn,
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
              // A failed row says what failed, never the line it showed while it ran.
              lastLine:
                update.lastLine === '' && update.state !== OnboardingRowState.Failed
                  ? row.lastLine
                  : update.lastLine,
            }
          : row,
      ),
    });
  }

  /**
   * An unchanged proof has no Commit to ride on, so it keeps only the public download families it used: the
   * setup the builder already has needed them. Hosts the judge cleared stay with the run until the builder's
   * Keep (`keepJudgedHosts`), never a project rule written with no click.
   */
  function keepRunHosts(projectId: ProjectId, hosts: readonly RunHost[]): void {
    const downloads = hosts.filter((entry) => entry.reason === RunHostReason.PublicDownload);
    if (downloads.length > 0)
      keepSetupHosts(
        deps.state,
        projectId,
        downloads.map((entry) => entry.host),
      );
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
        // The repair branch's tip when this proof goes on from its edits, else the base.
        sha: record.tip ?? record.sha,
        file: record.draft,
        profile: record.profile,
        variant: record.variant,
        fixedComposeName: record.fixedComposeName,
        teardownRisk: record.teardownRisk,
        onRow: (update) => {
          applyRow(projectId, update);
        },
        onWait: (wait) => {
          const current = readRecord(deps.state.db, projectId);
          if (current !== null && current.state === OnboardingState.Proving)
            save({ ...current, wait: waitOf(entry, wait) });
        },
        onLog: (path) => {
          if (entry !== undefined) entry.logPath = path;
        },
        onRunHosts: (runHosts) => {
          const current = readRecord(deps.state.db, projectId);
          if (current !== null && current.state === OnboardingState.Proving)
            save({ ...current, runHosts });
        },
      },
      signal,
    );
    signal.throwIfAborted();
    const current = readRecord(deps.state.db, projectId);
    if (current === null || current.state !== OnboardingState.Proving) return;
    const ended = now();
    if (!result.ok) {
      // A failure the machine or 10db's environment causes is not the project's to fix: it fails as it is.
      // A step whose command was refused hosts and failed goes straight to its Allow button: no session can
      // open a host the sandbox keeps shut. A step that failed some other way is still the project's to fix.
      const repairs = current.repairAllowed && !result.environment && !result.refusalFailed;
      const repairBlocked = repairs ? (deps.repair?.blocked(projectId) ?? null) : null;
      const taskId =
        repairs && repairBlocked === null ? startRepair(projectId, current, result) : null;
      if (taskId !== null) {
        await repairing(projectId, taskId, signal);
        return;
      }
      const blocked = repairBlocked;
      save({
        ...current,
        state: OnboardingState.Failed,
        endedAt: ended,
        wait: null,
        failure: { ...result.failure, repairBlocked: blocked },
        tookOverAt: result.tookOver ? current.sha : null,
        unsafe: result.unsafe,
      });
      tellEnded(projectId, current);
      return;
    }
    // The record first, then the picture, then the ref: a daemon that dies between them is put right by
    // `recover`, which keeps the ref again from the record.
    const made =
      current.tip !== null && current.tip !== current.sha
        ? {
            tip: current.tip,
            changed: true,
            files: await deps.git.filesChangedBetween(project.repoPath, record.sha, current.tip),
          }
        : await makeDraftCommit(deps.git, project.repoPath, record.sha, record.draft);
    const files = made.changed ? ('files' in made ? made.files : [PROJECT_FILE_NAME]) : [];
    // Nothing to Commit: the base holds the draft, or the folder's own landed commit already does.
    const commit: OnboardingCommit | null = made.changed
      ? await alreadyLanded(project.repoPath, current.landed, made.tip, files)
      : { kind: OnboardingCommitKind.Folder, url: null, sha: made.tip, at: ended, merged: true };
    save({
      ...current,
      state: commit === null ? OnboardingState.Proved : OnboardingState.Committed,
      endedAt: ended,
      wait: null,
      failure: null,
      proof: result.proof,
      tip: made.tip,
      branchChanges: files,
      commit,
      landed: commit === null ? current.landed : null,
    });
    writePicture(projectId, result.picture);
    if (commit !== null) keepRunHosts(projectId, current.runHosts);
    if (made.changed) await keepDraftRef(deps.git, project.repoPath, projectId, made.tip);
    // A draft the base's own file now equals leaves no earlier attempt's ref standing as the project's proposal.
    else await abandonDraftCommit(deps.git, project.repoPath, projectId, record.attempt);
    tellEnded(projectId, current);
  }

  /**
   * The rows as a session's failed proof left them: each step it reached has the proof's state. A row that
   * already started keeps its start, so the time of a step the session fixed holds the session's own.
   */
  const provedRows = (rows: readonly RecordRow[], updates: readonly RowUpdate[]): RecordRow[] =>
    updates.reduce<RecordRow[]>(
      (all, update) =>
        all.map((row) =>
          row.step === update.step
            ? { ...row, state: update.state, startedAt: row.startedAt ?? update.startedAt }
            : row,
        ),
      [...rows],
    );

  /** The row of the failing step is fixing while the session works; the rows after it wait for the next proof. */
  function fixingRows(rows: readonly RecordRow[], step: OnboardingStep): RecordRow[] {
    const at = rows.findIndex((row) => row.step === step);
    return rows.map((row, index) =>
      index === at
        ? { ...row, state: OnboardingRowState.Fixing }
        : index > at
          ? { ...row, state: OnboardingRowState.Waiting, startedAt: null, lastLine: '' }
          : row,
    );
  }

  /**
   * A failed proof of a run that may repair, with a session that can run: the run goes to repairing and the
   * session begins. Null when it cannot (a project with no area for it), and the run fails as it did.
   */
  function startRepair(
    projectId: ProjectId,
    current: OnboardingRecord,
    result: {
      readonly failure: OnboardingFailure;
      readonly tookOver: boolean;
      readonly unsafe: boolean;
    },
  ): TaskId | null {
    if (deps.repair === undefined || current.sha === null) return null;
    let taskId: TaskId;
    try {
      taskId = deps.repair.begin(projectId, {
        failure: result.failure,
        sha: current.sha,
        draft: current.draft,
      });
    } catch (error) {
      deps.logger.warn({ err: error, projectId }, 'onboarding could not begin a setup session');
      return null;
    }
    save({
      ...current,
      state: OnboardingState.Repairing,
      endedAt: null,
      wait: null,
      failure: result.failure,
      tookOverAt: result.tookOver ? current.sha : null,
      unsafe: result.unsafe,
      repair: { taskId, wait: null },
      rows: fixingRows(current.rows, result.failure.step),
    });
    return taskId;
  }

  /** Ends a repairing run with the words the session left, at the row it was fixing. */
  function failRepair(
    projectId: ProjectId,
    taskId: TaskId,
    sentence: string,
    said: { readonly headline: string; readonly decide: string | null } | null = null,
  ): void {
    const record = readRecord(deps.state.db, projectId);
    if (record?.state !== OnboardingState.Repairing || record.repair?.taskId !== taskId) return;
    const step = record.failure?.step ?? OnboardingStep.Start;
    save({
      ...record,
      state: OnboardingState.Failed,
      endedAt: now(),
      wait: null,
      repair: null,
      rows: record.rows.map((row) =>
        row.step === step
          ? { ...row, state: OnboardingRowState.Failed }
          : row.state === OnboardingRowState.Waiting
            ? { ...row, state: OnboardingRowState.Skipped }
            : row,
      ),
      failure: {
        step,
        sentence: maskedProse(sentence),
        tail: record.failure?.tail ?? '',
        repairBlocked: null,
        blockedHosts: record.failure?.blockedHosts ?? [],
        headline: said?.headline ?? null,
        decide: said?.decide ?? null,
      },
    });
    tellEnded(projectId, record);
  }

  /** Waits for the session of a repairing run to end, by a tool, a spent budget, its lane ending, or a stop. */
  async function repairing(
    projectId: ProjectId,
    taskId: TaskId,
    signal: AbortSignal,
  ): Promise<void> {
    const repair = deps.repair;
    if (repair === undefined) return;
    const woken = Promise.withResolvers<LaneEnd>();
    laneEnds.set(taskId, woken.resolve);
    const watching = new AbortController();
    const stop = (): void => {
      watching.abort();
    };
    // Read as a call: the awaits below may have run past a stop.
    const stopped = (): boolean => signal.aborted;
    signal.addEventListener('abort', stop, { once: true });
    try {
      const ended = await Promise.race([
        woken.promise,
        repair.over(taskId, watching.signal, () => laneProofs.has(projectId)),
      ]);
      if (signal.aborted || ended.kind === 'stopped') return;
      laneProofs.get(projectId)?.controller.abort();
      await repair.end(taskId);
      if (stopped()) return;
      switch (ended.kind) {
        case 'proved':
          return;
        case 'cannot':
          failRepair(projectId, taskId, ended.words, {
            headline: ended.headline,
            decide: ended.decide,
          });
          return;
        case 'refused':
          failRepair(projectId, taskId, ended.words);
          return;
        case 'spent':
          failRepair(projectId, taskId, OUT_OF_TIME_SENTENCE);
          return;
        case 'ended':
          failRepair(projectId, taskId, NO_PROOF_SENTENCE);
          return;
      }
    } finally {
      watching.abort();
      signal.removeEventListener('abort', stop);
      laneEnds.delete(taskId);
    }
  }

  /** The worktree a repair session works in, from its lane's batch. */
  function laneFolder(taskId: TaskId): string | null {
    const run = latestWorkstreamOf(deps.state.db, taskId);
    if (run?.batchId == null) return null;
    return getBatch(deps.state.db, run.batchId).worktreePath;
  }

  /** What a failed `prove_app` tells the session: the step, the sentence and the tail. */
  const failedWords = (failure: OnboardingFailure): string =>
    `Not proved. The "${failure.step}" step failed: ${failure.sentence}${failure.tail === '' ? '' : `\nWhat it printed (masked):\n${failure.tail}`}`;

  /**
   * Records a proof of the session's HEAD, and answers what the session is told. A pass is one record write,
   * then the picture, then the ref, then the lane is ended by the run; `recover` settles a gap.
   */
  async function settleLane(
    projectId: ProjectId,
    taskId: TaskId,
    head: string,
    draft: Draft,
    rows: readonly RowUpdate[],
    result: Proved,
  ): Promise<string> {
    const current = readRecord(deps.state.db, projectId);
    if (
      current?.state !== OnboardingState.Repairing ||
      current.repair?.taskId !== taskId ||
      current.sha === null
    )
      return LANE_ENDED_WORDS;
    if (!result.ok) {
      save({
        ...current,
        wait: null,
        failure: result.failure,
        tookOverAt: result.tookOver ? head : current.tookOverAt,
        // The session now fixes the step this proof stopped at, which may be past the one it began on.
        rows: fixingRows(provedRows(current.rows, rows), result.failure.step),
      });
      return failedWords(result.failure);
    }
    const project = getProject(deps.state.db, projectId);
    const base = current.sha;
    const files = await deps.git.filesChangedBetween(project.repoPath, base, head);
    const unchanged = files.length === 0;
    const held = unchanged
      ? null
      : await alreadyLanded(project.repoPath, current.landed, head, files);
    // A Stop or a spent clock that landed during the reads stands: the record is read again.
    const latest = readRecord(deps.state.db, projectId);
    if (latest?.state !== OnboardingState.Repairing || latest.repair?.taskId !== taskId)
      return LANE_ENDED_WORDS;
    const ended = now();
    const commit: OnboardingCommit | null = unchanged
      ? { kind: OnboardingCommitKind.Folder, url: null, sha: head, at: ended, merged: true }
      : held;
    // A row that already started keeps its start, so the fixed step's time holds the session's own; the rows
    // after it, which waited, take the proof's.
    const proved = rows.reduce<RecordRow[]>(
      (all, update) =>
        all.map((row) =>
          row.step === update.step
            ? {
                ...row,
                state: update.state,
                startedAt: row.startedAt ?? update.startedAt ?? null,
                lastLine: '',
              }
            : row,
        ),
      latest.rows.map((row) =>
        row.state === OnboardingRowState.Fixing
          ? { ...row, state: OnboardingRowState.Passed }
          : row,
      ),
    );
    save({
      ...latest,
      state: commit === null ? OnboardingState.Proved : OnboardingState.Committed,
      endedAt: ended,
      wait: null,
      failure: null,
      repair: null,
      rows: proved,
      draft: draft.actions,
      profile: draft.profile,
      variant: draft.variant,
      fixedComposeName: draft.fixedComposeName,
      teardownRisk: draft.teardownRisk,
      proof: result.proof,
      tip: head,
      branchChanges: files,
      commit,
      landed: commit === null ? latest.landed : null,
    });
    writePicture(projectId, result.picture);
    if (unchanged) keepRunHosts(projectId, latest.runHosts);
    if (!unchanged) await keepDraftRef(deps.git, project.repoPath, projectId, head);
    tellEnded(projectId, current);
    laneEnds.get(taskId)?.({ kind: 'proved' });
    return `Proved at ${shortSha(head)}. 10db keeps the branch and your session ends now; nothing more is needed.`;
  }

  /** `prove_app`: refuses what can't be proved, proves the lane's HEAD in a fresh copy, answers how it went. */
  async function proveLane(taskId: TaskId): Promise<string> {
    const projectId = onboardingProjectOf(deps.state.db, taskId);
    const record = projectId === null ? null : readRecord(deps.state.db, projectId);
    const entry = projectId === null ? undefined : live.get(projectId);
    if (
      projectId === null ||
      record?.state !== OnboardingState.Repairing ||
      record.repair?.taskId !== taskId ||
      record.sha === null ||
      entry === undefined
    )
      return LANE_ENDED_WORDS;
    const folder = laneFolder(taskId);
    if (folder === null) return 'This session has no worktree to prove.';
    const project = getProject(deps.state.db, projectId);
    const checked = await checkLane(
      { git: deps.git },
      project,
      { folder, sha: record.sha },
      entry.controller.signal,
    );
    if (!checked.ok) return checked.refusal;
    const { tookOverAt } = record;
    if (
      tookOverAt !== null &&
      (await deps.git.filesChangedBetween(project.repoPath, tookOverAt, checked.head)).length === 0
    )
      return `Nothing has changed since ${shortSha(tookOverAt)}, whose start took over a compose stack that was already there. Give each copy a stack of its own, commit, then call prove_app again.`;
    const flight = laneProofs.get(projectId);
    if (flight !== undefined && flight.head !== checked.head)
      return `A proof of ${shortSha(flight.head)} is running; wait for it, then call prove_app again.`;
    let answer = flight?.answer;
    if (answer === undefined) {
      const { head, draft } = checked;
      const rows: RowUpdate[] = [];
      const controller = new AbortController();
      const stopWith = (): void => {
        controller.abort();
      };
      entry.controller.signal.addEventListener('abort', stopWith, { once: true });
      answer = (async () => {
        const result = await deps.prover.prove(
          {
            project,
            sha: head,
            file: draft.actions,
            profile: draft.profile,
            variant: draft.variant,
            fixedComposeName: draft.fixedComposeName,
            teardownRisk: draft.teardownRisk,
            onRow: (update) => {
              rows.push(update);
            },
            onWait: (wait) => {
              const current = readRecord(deps.state.db, projectId);
              if (current?.state === OnboardingState.Repairing)
                save({ ...current, wait: waitOf(entry, wait) });
            },
            onLog: (path) => {
              entry.logPath = path;
            },
            onRunHosts: (runHosts) => {
              const current = readRecord(deps.state.db, projectId);
              if (current?.state === OnboardingState.Repairing) save({ ...current, runHosts });
            },
          },
          controller.signal,
        );
        if (controller.signal.aborted) return LANE_ENDED_WORDS;
        return settleLane(projectId, taskId, head, draft, rows, result);
      })().finally(() => {
        entry.controller.signal.removeEventListener('abort', stopWith);
        if (laneProofs.get(projectId)?.answer === answer) laneProofs.delete(projectId);
      });
      laneProofs.set(projectId, { head, answer, controller });
    }
    // Never past the tool's own time limit: the session calls again to keep waiting.
    const waitMs = Math.min(
      (project.humanWaitMinutes + 5) * 60_000 - TOOL_ANSWER_MARGIN_MS,
      PROVE_WAIT_CAP_MS,
    );
    const timer = Promise.withResolvers<string>();
    const handle = setTimeout(() => {
      timer.resolve(`Still proving ${shortSha(checked.head)}; call prove_app again to wait for it`);
    }, waitMs);
    try {
      return await Promise.race([answer, timer.promise]);
    } finally {
      clearTimeout(handle);
    }
  }

  /** `cannot_work_out`: ends the session with its words, which the run fails with. */
  function cannotWorkOut(taskId: TaskId, input: CannotWorkOutInput): string {
    const projectId = onboardingProjectOf(deps.state.db, taskId);
    const record = projectId === null ? null : readRecord(deps.state.db, projectId);
    const wake = laneEnds.get(taskId);
    if (
      record?.state !== OnboardingState.Repairing ||
      record.repair?.taskId !== taskId ||
      wake === undefined
    )
      return LANE_ENDED_WORDS;
    const found = maskedProse(input.found.trim());
    const headline = maskedProse(input.headline.trim());
    const decide = maskedProse((input.decide ?? '').trim());
    wake({
      kind: 'cannot',
      words: found === '' ? (headline === '' ? NO_PROOF_SENTENCE : headline) : found,
      headline,
      decide: decide === '' ? null : decide,
    });
    return 'Recorded. The builder is told what stopped you and what they decide. Your session ends now.';
  }

  /** Ends a repairing run's session whose run is being replaced: the branch and its commits stay. */
  async function endRepair(projectId: ProjectId): Promise<void> {
    const record = readRecord(deps.state.db, projectId);
    if (record?.state === OnboardingState.Repairing && record.repair !== null)
      await deps.repair?.end(record.repair.taskId);
  }

  /** Ends a run that could not go on, with the sentence at the row it was on. */
  function failRun(projectId: ProjectId, error: unknown): void {
    const record = readRecord(deps.state.db, projectId);
    if (record === null || !IN_FLIGHT.includes(record.state)) return;
    const reason = error instanceof Error ? error.message : String(error);
    // A repairing run's row is fixing; one whose row already failed keeps the step it failed at.
    const step =
      record.rows.find((row) => isWorking(row.state))?.step ??
      record.failure?.step ??
      OnboardingStep.Read;
    save({
      ...record,
      state: OnboardingState.Failed,
      endedAt: now(),
      wait: null,
      repair: null,
      rows: withRow(record.rows, step, { state: OnboardingRowState.Failed }),
      failure: {
        step,
        sentence: maskedProse(
          step === OnboardingStep.Read ? `10db could not read the repository: ${reason}` : reason,
        ),
        tail: '',
        repairBlocked: null,
        blockedHosts: [],
        headline: null,
        decide: null,
      },
    });
  }

  /** The run's work, from Notice or, for a run a restarted daemon picks up, from the proof. */
  function run(
    projectId: ProjectId,
    from: 'notice' | 'prove' | 'repair',
    fromBranch = false,
  ): void {
    const controller = new AbortController();
    const entry: Live = { controller, done: Promise.resolve(), logPath: null, startAnyway: null };
    const work = (): Promise<void> => {
      if (from === 'notice') return notice(projectId, controller.signal, fromBranch);
      if (from === 'prove') return prove(projectId, controller.signal);
      // A session a restarted daemon found still working is waited on again.
      const taskId = readRecord(deps.state.db, projectId)?.repair?.taskId;
      return taskId === undefined
        ? Promise.resolve()
        : repairing(projectId, taskId, controller.signal);
    };
    // Registered before the work starts, so the proof finds its entry for the log.
    live.set(projectId, entry);
    entry.done = work()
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

  /** Tells the run ended, as its record reads now, or as `before` if the record is gone. */
  function tellEnded(projectId: ProjectId, before: OnboardingRecord): OnboardingRunDto {
    const run = runDto(readRecord(deps.state.db, projectId) ?? before, deps.clock.now());
    deps.ended?.(projectId, run);
    return run;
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
      landed: null,
      failure: null,
      endedAt: current.endedAt ?? commit.at,
    });
    return tellEnded(projectId, current);
  }

  /** The commit Notice reads of the base, as the 10db.json read it. */
  async function baseFile(projectId: ProjectId): Promise<{ sha: string; text: string | null }> {
    const project = getProject(deps.state.db, projectId);
    const sha = await baseCommit(projectId);
    return { sha, text: await fileTextAt(project.repoPath, sha) };
  }

  /** Whether the base has every file the run changed beside `10db.json`, as the run left it. */
  async function holdsOtherChanges(
    projectId: ProjectId,
    record: OnboardingRecord,
    base: string,
  ): Promise<boolean> {
    const others = otherChanges(record);
    if (others.length === 0) return true;
    if (record.tip === null) return false;
    const { repoPath } = getProject(deps.state.db, projectId);
    const differ = await deps.git.filesChangedBetween(repoPath, record.tip, base);
    return !others.some((path) => differ.includes(path));
  }

  /** What the base now says to the run: its file holds the draft (merged), or another file, or a path it reads moved. */
  async function readBase(
    projectId: ProjectId,
    paths: readonly string[],
    fileChanged: boolean,
    pullRequestMerged = false,
  ): Promise<void> {
    const record = readRecord(deps.state.db, projectId);
    // A file the base changed under a session that works: it ends, its branch is kept, and Notice reads the
    // new base. A base that moved over other paths leaves the session on its branch.
    if (record?.state === OnboardingState.Repairing && fileChanged && live.has(projectId)) {
      const base = await baseFile(projectId);
      if (record.baseSha === base.sha) return;
      // The run stops first: a lane ended under a run still watching it would read as one that ended on its own.
      await abortRun(projectId);
      await endRepair(projectId);
      api.start(projectId, OnboardingWhy.FileChanged, { repair: record.repairAllowed });
      api.background(projectId);
      return;
    }
    if (
      record === null ||
      live.has(projectId) ||
      committing.has(projectId) ||
      IN_FLIGHT.includes(record.state)
    )
      return;
    // A commit that changed other files too can merge and leave the file's own text as it was.
    const mayHaveMerged = record.commit?.merged === false && otherChanges(record).length > 0;
    if (fileChanged || mayHaveMerged) {
      const base = await baseFile(projectId);
      if (base.text === null) return;
      const parsed = parseProjectFile(base.text);
      const waiting = record.commit !== null && !record.commit.merged;
      if (
        parsed.problem === null &&
        Object.keys(record.draft).length > 0 &&
        isDeepStrictEqual(parsed.actions, record.draft)
      ) {
        if (
          (record.state === OnboardingState.Proved || waiting) &&
          (pullRequestMerged || (await holdsOtherChanges(projectId, record, base.sha)))
        )
          recordCommit(projectId, {
            kind: record.commit?.kind ?? OnboardingCommitKind.Folder,
            url: record.commit?.url ?? null,
            sha: record.commit?.sha ?? base.sha,
            at: now(),
            merged: true,
          });
        return;
      }
      if (!fileChanged) return;
      // Another file is the base's, and a base the run has not seen: it wins, the commit waiting on it is
      // dropped with the run, and the app is proved again in the background.
      if (record.baseSha !== base.sha && record.state !== OnboardingState.NoApp) {
        api.start(projectId, OnboardingWhy.FileChanged, { repair: false });
        api.background(projectId);
      }
      return;
    }
    const reads = new Set(record.reads);
    // An open pull request waits for its merge; a setup on the base, or landed in the folder, is proved again.
    if (
      record.state === OnboardingState.Committed &&
      (record.commit?.merged === true || unpushedLanding(record) !== null) &&
      paths.some((path) => reads.has(path))
    ) {
      api.start(projectId, OnboardingWhy.BaseMoved, { repair: false });
      api.background(projectId);
    }
  }

  /** A commit the builder asked for and a restart cut off goes on: it finds what the first try made. */
  function resumeCommit(projectId: ProjectId): void {
    api.commit(projectId, stopping.signal).catch((error: unknown) => {
      deps.logger.warn({ err: error, projectId }, 'onboarding could not finish a commit');
    });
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
        runHosts: [],
        dockerTurnedOn: false,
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
        teardownRisk: null,
        noApp: false,
        tip: null,
        tookOverAt: null,
        unsafe: false,
        notNow: false,
        openedTask: null,
        pending: null,
        // A branch an earlier commit left on origin is still 10db's: the next push leases its tip.
        closedSha: found?.commit?.sha ?? found?.closedSha ?? null,
        setUpBefore: wasSetUp(found, readAppPreviewHealth(deps.state.db, projectId).state),
        landed: found === null ? null : (unpushedLanding(found) ?? found.landed),
      };
      // The last proof's picture is not this run's.
      rmSync(picturePath(projectId), { force: true });
      save(record);
      // A Try Again after a session worked goes on from the edits it left on its branch.
      run(projectId, 'notice', found?.state === OnboardingState.Failed && options.repair);
      return runDto(record, deps.clock.now());
    },
    openAsTask(projectId) {
      const record = readRecord(deps.state.db, projectId);
      if (record?.failure == null)
        throw new ConflictError('There is no failed run to open as a task.');
      if (record.state === OnboardingState.Repairing)
        throw new ConflictError('A setup session is still working on it.');
      // One task a run: a second click finds the first, until the builder removes it.
      if (
        record.openedTask !== null &&
        getTask(deps.state.db, record.openedTask).status !== TaskStatus.Cancelled
      )
        return record.openedTask;
      const project = getProject(deps.state.db, projectId);
      const input = openedTask({ project, failure: record.failure, draft: record.draft });
      return deps.state.write((ctx) => {
        const id = insertTask(ctx, projectId, input).id;
        writeRecord(ctx, { ...record, openedTask: id });
        return id;
      });
    },
    proveLane,
    cannot: cannotWorkOut,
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
    inFlight(projectId) {
      const found = readRecord(deps.state.db, projectId);
      return found !== null && live.has(projectId) && IN_FLIGHT.includes(found.state);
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
      const entry = await abortRun(projectId);
      if (found.state === OnboardingState.Repairing && found.repair !== null)
        await deps.repair?.end(found.repair.taskId);
      const target = targetOf(found);
      if (entry !== undefined && target !== null) await deps.runtime.retire(target);
      const stopped = readRecord(deps.state.db, projectId);
      if (stopped === null || !IN_FLIGHT.includes(stopped.state)) return null;
      const step = stopped.rows.find((row) => isWorking(row.state))?.step ?? OnboardingStep.Read;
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
        failure: {
          step,
          sentence: STOPPED_SENTENCE,
          tail: '',
          repairBlocked: null,
          blockedHosts: [],
          headline: null,
          decide: null,
          stopReason: OnboardingStopReason.ByYou,
        },
      });
      return tellEnded(projectId, stopped);
    },
    async speedUp(projectId, stops) {
      const found = readRecord(deps.state.db, projectId);
      // Only a proof that is waiting for room offers an app to stop.
      if (found === null || found.wait === null) return;
      await deps.runtime.stop(stops);
    },
    startAnyway(projectId) {
      live.get(projectId)?.startAnyway?.();
    },
    get(projectId) {
      const found = readRecord(deps.state.db, projectId);
      if (found === null) return null;
      const dto = runDto(found, deps.clock.now());
      const line = lastLineOf(live.get(projectId)?.logPath ?? null);
      const taskId = found.state === OnboardingState.Repairing ? found.repair?.taskId : undefined;
      return {
        ...dto,
        rows: dto.rows.map((row) => {
          if (row.state === OnboardingRowState.Running && line !== '')
            return { ...row, lastLine: line };
          if (row.state === OnboardingRowState.Fixing && taskId !== undefined)
            return { ...row, repairSteps: [...(deps.repair?.steps(taskId) ?? [])] };
          return row;
        }),
        repair:
          taskId === undefined ? dto.repair : { taskId, wait: deps.repair?.wait(taskId) ?? null },
      };
    },
    statuses() {
      return listActiveProjects(deps.state.db).map((project) => {
        const record = readRecord(deps.state.db, project.id);
        const health = readAppPreviewHealth(deps.state.db, project.id).state;
        const effective =
          record?.state === OnboardingState.Proved && onlyTheFile(record)
            ? withDraftFile(project, record.draft, record.profile)
            : project;
        return {
          projectId: project.id,
          copyStartAvailable: copyStartCommand(effective) !== null,
          running: live.has(project.id),
          state: record?.state ?? null,
          health,
          setUpBefore: wasSetUp(record, health),
        };
      });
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
      return onlyTheFile(record) ? record.draft : null;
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
        const commit = await commitOnboarding(commitDeps, project, stopping.signal);
        return recordCommit(projectId, commit);
      })().finally(() => {
        committing.delete(projectId);
      });
      committing.set(projectId, work);
      return work;
    },
    keepJudgedHosts(projectId) {
      const record = readRecord(deps.state.db, projectId);
      if (record === null) throw new NotFoundError('onboarding run', projectId);
      if (record.state !== OnboardingState.Committed || record.branchChanges.length > 0)
        throw new ConflictError('There is no unchanged setup run to keep hosts for.');
      keepSetupHosts(
        deps.state,
        projectId,
        record.runHosts.filter((entry) => entry.reason === RunHostReason.Judge).map((e) => e.host),
      );
      return runDto(record, deps.clock.now());
    },
    proposal(projectId) {
      const record = readRecord(deps.state.db, projectId);
      // A landing being proved again, or whose proof failed, is still the builder's commit.
      if (record?.commit === null && record.landed !== null) {
        const { actions, commit } = record.landed;
        return { actions, sha: commit.sha, url: null, onlyFile: true, usable: true };
      }
      if (record?.state !== OnboardingState.Committed || record.commit === null) return null;
      if (record.commit.merged) return null;
      const onlyFile = onlyTheFile(record);
      return {
        actions: record.draft,
        sha: record.commit.sha,
        url: record.commit.url,
        onlyFile,
        usable: onlyFile || record.commit.kind === OnboardingCommitKind.Folder,
      };
    },
    fileProof(projectId, file) {
      const record = readRecord(deps.state.db, projectId);
      if (
        record === null ||
        !isDeepStrictEqual(file.actions, record.draft) ||
        !isDeepStrictEqual(file.copy, record.profile)
      )
        return { kind: 'unknown' };
      if (record.state === OnboardingState.Proved || record.state === OnboardingState.Committed) {
        if (record.proof === null) return { kind: 'unknown' };
        // A copy is cut from the base: a proof that needed more than the file says nothing good of it until it merges.
        return record.commit?.merged === true || otherChanges(record).length === 0
          ? { kind: 'proved', at: record.proof.at }
          : { kind: 'unsafe' };
      }
      // A start that failed says the app is broken, not that a copy of it harms anything.
      return { kind: record.unsafe ? 'unsafe' : 'unknown' };
    },
    landedCommit(projectId) {
      const record = readRecord(deps.state.db, projectId);
      const commit = record?.commit ?? record?.landed?.commit;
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
      // A push a restart cut off may have reached the branch: origin says which of 10db's commits it holds.
      const held =
        record.pending === null
          ? undefined
          : (await deps.git.originBranchTips(project.repoPath, PROPOSAL_BRANCH, net)).get(
              PROPOSAL_BRANCH,
            );
      // A commit in flight settles the run itself.
      if (committing.has(projectId)) return;
      const current = readRecord(deps.state.db, projectId);
      if (current?.commit === null || current?.commit.url !== record.commit.url) return;
      if (pr.state === PrState.Merged) {
        // The proposal stays laid over until the base read holds the file: the base is fetched, then read.
        await deps.git.fetch(project.repoPath, project.baseBranch, net);
        await readBase(projectId, [], true, true);
        return;
      }
      // Closed unmerged: the proposal is dropped, the run goes back to proved, and the branch's tip is kept so the
      // next Commit leases it. A push still pending goes too, so no restart opens another without a click.
      save({
        ...current,
        state: OnboardingState.Proved,
        commit: null,
        pending: null,
        closedSha: held !== undefined && held === current.pending?.sha ? held : current.commit.sha,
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
      const project = getProject(deps.state.db, projectId);
      // Written over the base's file, as Commit writes it, so the diff names what Commit keeps and drops.
      const base = await fileTextAt(project.repoPath, record.sha);
      const text = draftFileText(record.draft, base ?? undefined);
      return { text, diff: simpleDiff(base ?? '', text) };
    },
    log(projectId) {
      const path = live.get(projectId)?.logPath ?? null;
      if (path === null) return '';
      try {
        return maskedProse(loginOutputTail(readFileSync(path, 'utf8')));
      } catch {
        return '';
      }
    },
    async forget(projectId) {
      const record = readRecord(deps.state.db, projectId);
      await abortRun(projectId);
      if (record?.state === OnboardingState.Repairing && record.repair !== null)
        await deps.repair?.end(record.repair.taskId);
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
        // A session left open by a pass that was recorded but not ended, or by a run that is gone, is ended.
        for (const taskId of openOnboardingTasks(deps.state.db, project.id))
          if (record?.state !== OnboardingState.Repairing || record.repair?.taskId !== taskId)
            await deps.repair?.end(taskId).catch((error: unknown) => {
              deps.logger.warn(
                { err: error, projectId: project.id },
                'onboarding could not end a session',
              );
            });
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
            case OnboardingState.Repairing: {
              // The runner recovers the session's lane; the run waits on it again. A lane that ended
              // meanwhile left no proof (a pass is one record write, so a proved run is never here).
              const taskId = record.repair?.taskId;
              const lane =
                taskId === undefined ? undefined : latestWorkstreamOf(deps.state.db, taskId);
              if (taskId !== undefined && lane !== undefined && !isTerminal(lane.state))
                run(project.id, 'repair');
              else {
                if (taskId !== undefined) await deps.repair?.end(taskId);
                failRun(project.id, new Error(NO_PROOF_SENTENCE));
                const failed = readRecord(deps.state.db, project.id);
                if (failed !== null) deps.ended?.(project.id, runDto(failed, deps.clock.now()));
              }
              break;
            }
            case OnboardingState.Proved:
              if (record.pending !== null) resumeCommit(project.id);
              if (record.tip !== null && record.tip !== record.baseSha) {
                const kept = await deps.git.keptRefs(project.repoPath, onboardingRef(project.id));
                if (kept.length === 0)
                  await keepDraftRef(deps.git, project.repoPath, project.id, record.tip);
              }
              break;
            case OnboardingState.Committed: {
              if (record.commit === null || record.commit.merged) break;
              // A push to the open pull request that a restart cut off: the pull request is read first, so one
              // merged or closed while the daemon was down gets no second one.
              if (record.pending !== null)
                await api.watchCommit(project.id, stopping.signal).catch((error: unknown) => {
                  deps.logger.warn(
                    { err: error, projectId: project.id },
                    'onboarding could not read the pull request',
                  );
                });
              // A commit that merged while the daemon was down is found by reading the base once.
              await readBase(project.id, [], true);
              const left = readRecord(deps.state.db, project.id);
              if (
                left?.state === OnboardingState.Committed &&
                left.commit?.merged === false &&
                left.pending !== null
              )
                resumeCommit(project.id);
              break;
            }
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
