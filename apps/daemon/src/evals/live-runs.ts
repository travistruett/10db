import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  AccountKind,
  EvalLiveRefusal,
  EvalLiveRefused,
  EvalLiveRunState,
  EvalLiveSpend,
  EvalSweepState,
  EventType,
  InvalidError,
  mintId,
  NotFoundError,
  type AccountId,
  type EvalLiveBillingAccountDto,
  type EvalLiveBillingDto,
  type EvalLiveKey,
  type EvalLivePreviewDto,
  type EvalLiveRunDto,
  type EvalLiveRunId,
  type EvalManifestSuite,
  type EvalSweepId,
  type EvalSuiteKey,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import {
  defaultAccountId,
  evalLiveRunStateOf,
  findAccountRow,
  finishEvalLiveRun,
  getEvalLiveRun,
  getEvalSweep,
  getProject,
  insertEvalLiveRun,
  interruptRunningEvalLiveRuns,
  listAccounts,
  listEvalLiveRuns,
  markEvalLiveRunStopRan,
  runningEvalLiveRun,
  runningEvalSweep,
  setEvalLiveRunSpent,
  type DbReader,
  type EvalLiveRunRow,
} from '@10db/db';
import { z } from 'zod';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import { readOpenRouterKey } from '../judge';
import type { Logger } from '../log';
import { openPreviewLedger, type PreviewLedger, type PreviewLedgers } from '../preview';
import type { GateRequest, GateResult, GateRunner } from '../verify';
import { defaultCapUsd, KEY_LIMIT_READ_MS, PAYS_FOR, SPEND_OF, SPEND_POLL_MS } from './eval-spend';
import { readEvalManifest } from './manifest-store';
import { modelEnvValue } from './model-env';
import type { EvalsService } from './service';

const REFUSAL_TEXT: Readonly<Record<EvalLiveRefusal | 'shuttingDown' | 'archived', string>> = {
  shuttingDown: '10db is stopping, so it starts no live eval.',
  archived: 'This project is archived.',
  [EvalLiveRefusal.NoLive]: 'This suite records no live run settings, so 10db has no Run for it.',
  [EvalLiveRefusal.NoSandbox]: 'This 10db runs no sandbox, so it will not run a live eval.',
  [EvalLiveRefusal.DockerOff]:
    "This suite runs in Docker and the project's Docker switch is off. Turn it on in the project's settings first.",
  [EvalLiveRefusal.ManifestChanged]:
    'The suite changed since the window showed it. Open Run again to see what it will do now.',
  [EvalLiveRefusal.Busy]: 'A live eval is already running in this project.',
  [EvalLiveRefusal.NoModels]: 'This suite takes no model from 10db, so it has no models to try.',
  [EvalLiveRefusal.BadModel]: 'A picked model is not one this suite accepts.',
  [EvalLiveRefusal.SpendUnreadable]:
    "10db could not read this account's spend from OpenRouter, so it could not hold the cap. Try again, or pick another account.",
  [EvalLiveRefusal.NoAccount]:
    'None of your accounts can pay for this suite. Add one for its provider in Settings › Accounts.',
};
const KEY_UNREADABLE_TEXT =
  "10db could not read this account's key, so the eval would have none. Check the account in Settings › Accounts, or pick another.";
const SWEEP_ENDED_TEXT = 'The sweep this run belongs to has ended, so the run does not start.';

/** What a refusal tells the builder; the sweep service speaks with the same words. */
export const refusalText = (refusal: EvalLiveRefusal): string => REFUSAL_TEXT[refusal];

/** A stop command ends the work inside the container; it gets this long. */
const STOP_COMMAND_MS = 2 * 60 * 1000;
const RECENT_RUNS = 5;

/**
 * Hashes everything the confirm window shows, and the project switches the run depends on: the suite's model
 * settings and the models this run picks.
 */
export function previewHash(
  suite: EvalManifestSuite,
  project: Pick<ProjectDto, 'sandboxDocker' | 'sandboxLoopback'>,
  models: readonly string[],
): string {
  const live = suite.live;
  return createHash('sha256')
    .update(
      JSON.stringify([
        suite.liveCommand ?? null,
        live?.stopCommand ?? null,
        live?.docker ?? false,
        live?.hosts ?? [],
        live?.envFiles ?? [],
        live?.loopback ?? false,
        live?.timeoutMinutes ?? null,
        project.sandboxDocker,
        project.sandboxLoopback,
        // Appended only when present, so a suite with no model env hashes as it did before.
        ...(live?.models === undefined ? [] : [live.models]),
        ...(models.length === 0 ? [] : [models]),
        ...(live === undefined || live.keys.length === 0 ? [] : [{ keys: live.keys }]),
      ]),
    )
    .digest('hex');
}

/** The key 10db hands the suite's command, or null when it takes none or reads its own from a file. */
function handedKey(suite: EvalManifestSuite): EvalLiveKey | null {
  const key = suite.live?.keys[0];
  return key === undefined || key.envFile !== undefined ? null : key;
}

export interface EvalLiveRunsDeps {
  /** The unslotted gate runner: a paid eval never waits for, or holds, a gate slot. */
  readonly gates: GateRunner;
  /** Where a run's processes are remembered; null refuses `no_sandbox`. */
  readonly ledgers: PreviewLedgers | null;
  /** False in a daemon with fake sessions. */
  readonly sandboxed: boolean;
  readonly dataDir: string;
  readonly state: StateStore;
  /** Reads the newest result's cost, for the confirm window. */
  readonly evals: Pick<EvalsService, 'suite'>;
  /** Every registered checkout, whose git state the command can't write. */
  readonly checkouts: () => string[];
  /** The project env the command is given, which the sandbox filters. */
  readonly env: () => Readonly<Record<string, string>>;
  readonly logger: Logger;
  /** Times the spend reads of a run on a live-spend account. */
  readonly clock: Clock;
  /** The outbound fetch the spend reads go through. */
  readonly fetch: typeof fetch;
  /** The account's key, through the check every account secret passes; null when it has none usable. */
  readonly keySecret: (accountId: AccountId) => Promise<string | null>;
}

/** Who a Run bills and the most it may spend; absent fields are the project's account and the window's default. */
export interface EvalLiveBillingAsk {
  readonly accountId?: AccountId;
  readonly capUsd?: number;
}

export interface EvalLiveRuns {
  /**
   * What a Run would do, for `models` when a sweep step or the model picker asks (none: a plain Run). A database
   * read and the manifest's own fields: it reads no account's key and calls no provider.
   */
  preview(
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
    models?: readonly string[],
  ): Promise<EvalLivePreviewDto>;
  /**
   * Who a Run would bill and what it should cost, on `accountId` (absent: the project's account). For an
   * OpenRouter account it reads the account's key and asks OpenRouter for the key's own limit, so only the opened
   * Run window asks for it.
   */
  billing(
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
    accountId?: AccountId,
  ): Promise<EvalLiveBillingDto>;
  /**
   * Starts the run the window showed; throws `EvalLiveRefused` and writes no row when it may not. With
   * `models` the run gets the suite's model variable; `sweepId` names the sweep it is a step of (which then
   * must still be running, checked in the write that starts the run), and `onSettled` fires once the row has
   * ended, with the run as it stands, or null when it could not be read back. With `billing` the run bills an
   * account and holds a cap; without it (a sweep's step) it records neither.
   */
  start(
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
    previewHash: string,
    opts?: {
      models?: readonly string[];
      sweepId?: EvalSweepId;
      onSettled?: (run: EvalLiveRunDto | null) => void;
      billing?: EvalLiveBillingAsk;
    },
  ): Promise<EvalLiveRunDto>;
  /** Sends the abort and answers; the run settles, and its stop command runs, in the background. Throws NotFoundError for one that is not running. */
  stop(projectId: ProjectId, runId: EvalLiveRunId): Promise<void>;
  list(projectId: ProjectId, suiteKey: EvalSuiteKey | null): EvalLiveRunDto[];
  /** Marks the runs a crash left `interrupted` at once and runs their stop commands in the background (a Run is refused busy until they settle); never starts a run. */
  recoverAtStart(): Promise<void>;
  /** Ends every run as the daemon stops: `interrupted`. */
  stopAll(): Promise<void>;
  /** Ends the project's run as the project is archived or removed: `interrupted`. */
  stopProject(projectId: ProjectId): Promise<void>;
}

/** Why a run was ended from outside: the state it settles in. */
type EndedBy =
  | typeof EvalLiveRunState.Stopped
  | typeof EvalLiveRunState.Interrupted
  | typeof EvalLiveRunState.Capped;

/** How a run's spend is read while it goes: from the account's OpenRouter key, against its usage at the start. */
interface LiveMeter {
  readonly key: string;
  readonly baselineUsd: number;
  readonly capUsd: number;
}

interface ActiveRun {
  readonly projectId: ProjectId;
  readonly abort: AbortController;
  endedBy: EndedBy | null;
  /** Why the run was cut short by 10db itself (its process could not be tracked); null otherwise. */
  failure: string | null;
  /** Set once the run's end is decided, so a Stop that comes after changes nothing. */
  decided: boolean;
  readonly settled: Promise<void>;
  /** The next spend read of a live-spend run; null when none is due. */
  poll: Timer | null;
}

const PickedModels = z.array(z.string());
/** The models a run picked, as its row stored them; none for a plain Run. */
const modelsOf = (row: Pick<EvalLiveRunRow, 'modelsJson'>): string[] =>
  row.modelsJson === null ? [] : PickedModels.parse(JSON.parse(row.modelsJson));

const dtoOf = (db: DbReader, row: EvalLiveRunRow, stopping = false): EvalLiveRunDto => ({
  id: row.id,
  projectId: row.projectId,
  suiteKey: row.suiteKey,
  state: evalLiveRunStateOf(row),
  startedAt: row.startedAt,
  endedAt: row.endedAt,
  exitCode: row.exitCode,
  tail: row.tail,
  costShownUsd: row.costShownUsd,
  stopRan: row.stopRan,
  stopping,
  accountId: row.accountId,
  accountLabel: row.accountId === null ? null : (findAccountRow(db, row.accountId)?.label ?? null),
  spend: row.spendMode,
  capUsd: row.capUsd,
  spentUsd: row.spentUsd,
});

const dollars = (usd: number): string => `$${usd.toFixed(2)}`;

export function createEvalLiveRuns(deps: EvalLiveRunsDeps): EvalLiveRuns {
  const { state } = deps;
  const active = new Map<EvalLiveRunId, ActiveRun>();
  /** Set when the daemon stops: nothing starts after it. */
  let closed = false;
  /** Stop commands of interrupted runs still running after a start, by project: a new Run waits for them. */
  const recovering = new Map<EvalLiveRunId, { projectId: ProjectId; done: Promise<void> }>();
  const recoveringIn = (projectId: ProjectId): boolean =>
    [...recovering.values()].some((r) => r.projectId === projectId);

  /** Tells the caller its run has ended, as its row now stands (null when unreadable); a throw there never reaches the run. */
  function settledBy(
    id: EvalLiveRunId,
    onSettled: ((run: EvalLiveRunDto | null) => void) | undefined,
  ): void {
    if (onSettled === undefined) return;
    try {
      let run: EvalLiveRunDto | null = null;
      try {
        const row = getEvalLiveRun(state.db, id);
        run = row === null ? null : dtoOf(state.db, row);
      } catch (error) {
        deps.logger.error(
          { runId: id, err: error instanceof Error ? error.message : String(error) },
          'a live eval run could not be read back to settle it',
        );
      }
      onSettled(run);
    } catch (error) {
      deps.logger.error(
        { runId: id, err: error instanceof Error ? error.message : String(error) },
        'a live eval run’s settle callback failed',
      );
    }
  }

  /** The run as the window shows it: `stopping` while a Stop or a daemon stop is settling it. */
  const viewOf = (row: EvalLiveRunRow): EvalLiveRunDto => {
    const run = active.get(row.id);
    return dtoOf(
      state.db,
      row,
      row.state === EvalLiveRunState.Running && run !== undefined && run.endedBy !== null,
    );
  };

  /**
   * The builder's accounts a Run of the suite can bill, with how each counts spend: those that can pay for the key
   * 10db hands its command. A suite that takes no key, or reads its own from a file, bills none.
   */
  const billable = (suite: EvalManifestSuite): EvalLiveBillingAccountDto[] => {
    const key = handedKey(suite);
    if (key === null) return [];
    const pays = PAYS_FOR[key.provider];
    return listAccounts(state.db)
      .filter((a) => pays.includes(a.kind))
      .map((a) => ({ id: a.id, label: a.label, kind: a.kind, spend: SPEND_OF[a.kind] }));
  };

  /**
   * The account a Run bills: the one asked for, which must be a live account of the builder's that can pay for the
   * suite, else the project's, else the default, else the first that can pay; null when none can.
   */
  function accountFor(
    accounts: readonly EvalLiveBillingAccountDto[],
    project: ProjectDto,
    asked: AccountId | undefined,
  ): EvalLiveBillingAccountDto | null {
    if (asked !== undefined) {
      const found = accounts.find((a) => a.id === asked);
      if (found !== undefined) return found;
      const row = findAccountRow(state.db, asked);
      if (row === undefined || row.archived)
        throw new InvalidError('That account is archived or not one of yours');
      throw new InvalidError("That account can't pay for this suite");
    }
    const fallback = defaultAccountId(state.db);
    return (
      accounts.find((a) => a.id === project.accountId) ??
      accounts.find((a) => a.id === fallback) ??
      accounts[0] ??
      null
    );
  }

  /** The account's key, or null when it has none usable; never throws. */
  async function keyOf(accountId: AccountId): Promise<string | null> {
    try {
      return await deps.keySecret(accountId);
    } catch (error) {
      deps.logger.warn(
        { accountId, err: error instanceof Error ? error.message : String(error) },
        'could not read an account’s key for a live eval’s spend',
      );
      return null;
    }
  }

  /** What the account's OpenRouter key has spent to date; null when it can't be read. */
  async function usageOf(key: string, timeoutMs: number): Promise<number | null> {
    const read = await readOpenRouterKey({
      key,
      fetch: deps.fetch,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return read.kind === 'key' ? read.usageUsd : null;
  }

  async function billingOf(
    project: ProjectDto,
    suite: EvalManifestSuite,
    asked: AccountId | undefined,
    estimateUsd: number | null,
  ): Promise<EvalLiveBillingDto> {
    const accounts = billable(suite);
    const account = accountFor(accounts, project, asked);
    let keyLimitUsd: number | null = null;
    let keyLimitRemainingUsd: number | null = null;
    if (account?.kind === AccountKind.OpenRouter) {
      const key = await keyOf(account.id);
      if (key !== null) {
        const read = await readOpenRouterKey({
          key,
          fetch: deps.fetch,
          signal: AbortSignal.timeout(KEY_LIMIT_READ_MS),
        });
        if (read.kind === 'key') {
          keyLimitUsd = read.limitUsd;
          keyLimitRemainingUsd = read.limitRemainingUsd;
        }
      }
    }
    const key = suite.live?.keys[0];
    return {
      accounts,
      provider: key?.provider ?? null,
      keyEnv: key?.env ?? null,
      keyFile: key?.envFile ?? null,
      payKinds: key === undefined ? [] : [...PAYS_FOR[key.provider]],
      accountId: account?.id ?? null,
      estimateUsd,
      defaultCapUsd: defaultCapUsd(estimateUsd),
      keyLimitUsd,
      keyLimitRemainingUsd,
    };
  }

  /** What the newest report written since the run began says it cost; null when none says. */
  async function reportedCostUsd(project: ProjectDto, row: EvalLiveRunRow): Promise<number | null> {
    try {
      const detail = await deps.evals.suite(project.id, project.repoPath, row.suiteKey, undefined);
      // Reports carry second-precision times; the run's start is floored to match.
      const since = Math.floor(Date.parse(row.startedAt) / 1000) * 1000;
      return detail.runs.find((r) => Date.parse(r.at) >= since)?.costUsd ?? null;
    } catch {
      return null;
    }
  }

  function suiteOf(projectId: ProjectId, suiteKey: EvalSuiteKey): EvalManifestSuite {
    const suite = readEvalManifest(state.db, projectId)?.manifest.suites.find(
      (s) => s.key === suiteKey,
    );
    if (suite === undefined) throw new NotFoundError('eval suite', suiteKey);
    return suite;
  }

  function refusalOf(
    suite: EvalManifestSuite,
    project: ProjectDto,
    sweepId: EvalSweepId | null,
  ): { refusal: EvalLiveRefusal; running: EvalLiveRunRow | null } | null {
    if (suite.live === undefined || suite.liveCommand === undefined)
      return { refusal: EvalLiveRefusal.NoLive, running: null };
    if (!deps.sandboxed || deps.ledgers === null)
      return { refusal: EvalLiveRefusal.NoSandbox, running: null };
    if (suite.live.docker && !project.sandboxDocker)
      return { refusal: EvalLiveRefusal.DockerOff, running: null };
    const running = runningEvalLiveRun(state.db, project.id);
    if (running !== null) return { refusal: EvalLiveRefusal.Busy, running };
    // A sweep holds the project between its steps; only its own steps may start.
    const sweep = runningEvalSweep(state.db, project.id);
    if (sweep !== null && sweep.id !== sweepId)
      return { refusal: EvalLiveRefusal.Busy, running: null };
    return recoveringIn(project.id) ? { refusal: EvalLiveRefusal.Busy, running: null } : null;
  }

  /** Why the picks are not a run this suite takes, or null: none to take, or one it does not accept. */
  function pickRefusal(
    suite: EvalManifestSuite,
    picked: readonly string[],
  ): { refusal: EvalLiveRefusal; running: null } | null {
    if (suite.live?.models === undefined)
      return { refusal: EvalLiveRefusal.NoModels, running: null };
    try {
      modelEnvValue(suite.live.models, picked);
      return null;
    } catch (error) {
      if (error instanceof EvalLiveRefused) return { refusal: error.refusal, running: null };
      throw error;
    }
  }

  async function lastCostUsd(project: ProjectDto, suiteKey: EvalSuiteKey): Promise<number | null> {
    try {
      const detail = await deps.evals.suite(project.id, project.repoPath, suiteKey, undefined);
      return detail.runs[0]?.costUsd ?? null;
    } catch {
      return null;
    }
  }

  /**
   * The gate request for the suite's command: a project with no id (so nothing turns Docker on), the
   * Docker and loopback switches only where both suite and project allow them, only the suite's own hosts,
   * and only its env files open for reading.
   */
  function requestOf(
    project: ProjectDto,
    suite: EvalManifestSuite,
    command: string,
    logPath: string,
    timeoutMs: number,
    extra: Pick<GateRequest, 'signal' | 'onSpawn' | 'modelEnv' | 'secretEnv'>,
  ): GateRequest {
    const live = suite.live;
    const docker = (live?.docker ?? false) && project.sandboxDocker;
    return {
      project: {
        repoPath: project.repoPath,
        sandboxLoopback: (live?.loopback ?? false) && project.sandboxLoopback,
        sandboxDocker: docker,
      },
      command,
      logPath,
      timeoutMs,
      env: deps.env(),
      rules: (live?.hosts ?? []).map((pattern) => ({
        toolName: 'SandboxNetworkAccess',
        pattern,
      })),
      checkouts: deps.checkouts(),
      dotEnvReadable: docker ? (live?.envFiles ?? []) : [],
      ...extra,
    };
  }

  function openLedger(): PreviewLedger | null {
    if (deps.ledgers === null) return null;
    return openPreviewLedger(deps.ledgers, (failure, error) => {
      deps.logger.warn(
        { failure, err: error instanceof Error ? error.message : String(error) },
        'could not track a live eval run’s processes',
      );
    });
  }

  /** Tracks a spawned group in the ledger; `lost` runs when it can't be, since the group would outlive the daemon. */
  const tracking =
    (ledger: PreviewLedger, lost: (message: string) => void) =>
    (pid: number): void => {
      ledger.track(pid).catch((error: unknown) => {
        lost(error instanceof Error ? error.message : String(error));
      });
    };

  /** Runs the suite's stop command once, in the run's ledger; true when it ran to an answer. */
  async function runStop(
    project: ProjectDto,
    suite: EvalManifestSuite,
    runId: EvalLiveRunId,
    ledger: PreviewLedger,
  ): Promise<boolean> {
    const command = suite.live?.stopCommand;
    if (command === undefined) return false;
    try {
      await deps.gates.run(
        requestOf(
          project,
          suite,
          command,
          join(deps.dataDir, 'logs', 'evals', `${runId}.stop.log`),
          STOP_COMMAND_MS,
          {
            onSpawn: tracking(ledger, (message) => {
              deps.logger.warn(
                { runId, err: message },
                'could not track a live eval’s stop command',
              );
            }),
          },
        ),
      );
      return true;
    } catch (error) {
      deps.logger.warn(
        { runId, err: error instanceof Error ? error.message : String(error) },
        'a live eval’s stop command failed',
      );
      return false;
    }
  }

  function announce(
    ctx: Parameters<Parameters<StateStore['write']>[0]>[0],
    row: Pick<EvalLiveRunRow, 'projectId' | 'suiteKey' | 'id'>,
    runState: EvalLiveRunState,
  ): void {
    ctx.emit({
      type: EventType.EvalLiveRunChanged,
      entityType: 'project',
      entityId: row.projectId,
      data: { projectId: row.projectId, suiteKey: row.suiteKey, runId: row.id, state: runState },
    });
  }

  function end(
    row: EvalLiveRunRow,
    runState: EvalLiveRunState,
    result: { readonly exitCode: number | null; readonly tail: string },
    stopRan: boolean,
    spentUsd?: number | null,
  ): void {
    state.write((ctx) => {
      const changed = finishEvalLiveRun(ctx, row.id, {
        state: runState,
        exitCode: result.exitCode,
        tail: result.tail,
        stopRan,
        ...(spentUsd === undefined ? {} : { spentUsd }),
      });
      if (!changed) return;
      announce(ctx, row, runState);
      // The Evals page and a covered task's block refetch on the project's change.
      ctx.emit({ type: EventType.ProjectChanged, entityType: 'project', entityId: row.projectId });
    });
  }

  /** Reads what a live-spend run has spent, records it, and stops the run once it reaches the cap. */
  function watchSpend(row: EvalLiveRunRow, run: ActiveRun, meter: LiveMeter): void {
    run.poll = deps.clock.setTimeout(() => {
      run.poll = null;
      void (async () => {
        const usage = await usageOf(meter.key, SPEND_POLL_MS);
        if (run.decided) return;
        if (usage !== null) {
          const spent = Math.max(0, usage - meter.baselineUsd);
          state.write((ctx) => {
            if (setEvalLiveRunSpent(ctx, row.id, spent))
              announce(ctx, row, EvalLiveRunState.Running);
          });
          if (spent >= meter.capUsd) {
            run.endedBy ??= EvalLiveRunState.Capped;
            run.abort.abort();
            return;
          }
        }
        watchSpend(row, run, meter);
      })().catch((error: unknown) => {
        deps.logger.warn(
          { runId: row.id, err: error instanceof Error ? error.message : String(error) },
          'could not read a live eval’s spend',
        );
        if (!run.decided) watchSpend(row, run, meter);
      });
    }, SPEND_POLL_MS);
  }

  /** What the run cost once it ended: its key's last read, its report's cost, or nothing to say. */
  async function finalSpend(
    row: EvalLiveRunRow,
    project: ProjectDto,
    meter: LiveMeter | null,
  ): Promise<number | null | undefined> {
    if (meter !== null) {
      const usage = await usageOf(meter.key, KEY_LIMIT_READ_MS);
      // An unreadable last read keeps the spend the run's polls recorded.
      return usage === null ? undefined : Math.max(0, usage - meter.baselineUsd);
    }
    if (row.spendMode === EvalLiveSpend.Reported) return reportedCostUsd(project, row);
    return undefined;
  }

  async function execute(
    row: EvalLiveRunRow,
    project: ProjectDto,
    suite: EvalManifestSuite,
    ledger: PreviewLedger,
    run: ActiveRun,
    modelEnv: GateRequest['modelEnv'],
    secretEnv: GateRequest['secretEnv'],
    meter: LiveMeter | null,
  ): Promise<void> {
    if (meter !== null) watchSpend(row, run, meter);
    let result: GateResult | null = null;
    let crashed: string | null = null;
    try {
      result = await deps.gates.run(
        requestOf(
          project,
          suite,
          row.command,
          row.logPath,
          (suite.live?.timeoutMinutes ?? 60) * 60_000,
          {
            signal: run.abort.signal,
            ...(modelEnv === undefined ? {} : { modelEnv }),
            // The billed account's key goes to the run alone; the stop command never gets it.
            ...(secretEnv === undefined ? {} : { secretEnv }),
            onSpawn: tracking(ledger, (message) => {
              // A paid run no ledger holds would outlive the daemon: end it.
              run.failure ??= `The run's processes could not be tracked, so it was ended: ${message}`;
              run.abort.abort();
            }),
          },
        ),
      );
    } catch (error) {
      crashed = error instanceof Error ? error.message : String(error);
      deps.logger.warn({ runId: row.id, err: crashed }, 'a live eval run failed to run');
    }
    // The end is decided here, once: a Stop that comes while the stop command or the ledger settles is too late.
    let finalState: EvalLiveRunState;
    if (run.endedBy !== null) finalState = run.endedBy;
    else if (result?.timedOut === true) finalState = EvalLiveRunState.TimedOut;
    else finalState = result?.exitCode === 0 ? EvalLiveRunState.Passed : EvalLiveRunState.Failed;
    run.decided = true;
    run.poll?.cancel();
    run.poll = null;
    const cut = run.endedBy !== null || result?.timedOut === true || run.failure !== null;
    let outcome = { exitCode: result?.exitCode ?? null, tail: result?.tail ?? '' };
    const capped =
      finalState === EvalLiveRunState.Capped && meter !== null
        ? `Spend reached the ${dollars(meter.capUsd)} cap, so 10db stopped the run.`
        : null;
    const why =
      run.failure ?? capped ?? (crashed === null ? null : `The run could not start: ${crashed}`);
    if (why !== null)
      outcome = { exitCode: outcome.exitCode, tail: `${why}\n${outcome.tail}`.trim() };
    try {
      const stopRan = cut ? await runStop(project, suite, row.id, ledger) : false;
      await ledger.end();
      // Read after the stop command, so what the eval spent while it wound down counts too.
      const spent = await finalSpend(row, project, meter);
      end(row, finalState, outcome, stopRan, spent);
    } finally {
      active.delete(row.id);
    }
  }

  /** Runs the stop command of a run a crash left, when its suite still hashes as the run did. */
  async function stopLeftBy(row: EvalLiveRunRow): Promise<void> {
    const project = getProject(state.db, row.projectId);
    const suite = readEvalManifest(state.db, row.projectId)?.manifest.suites.find(
      (s) => s.key === row.suiteKey,
    );
    // A suite that changed since the run began may stop something else: its stop command stays unrun.
    if (suite === undefined || previewHash(suite, project, modelsOf(row)) !== row.previewHash)
      return;
    if (!deps.sandboxed) return;
    const ledger = openLedger();
    if (ledger === null) return;
    const ran = await runStop(project, suite, row.id, ledger);
    await ledger.end();
    if (!ran) return;
    state.write((ctx) => {
      markEvalLiveRunStopRan(ctx, row.id);
      ctx.emit({ type: EventType.ProjectChanged, entityType: 'project', entityId: row.projectId });
    });
  }

  async function endAll(by: EndedBy, only: ProjectId | null): Promise<void> {
    if (only === null) closed = true;
    const runs = [...active.values()].filter((r) => only === null || r.projectId === only);
    for (const r of runs) {
      r.endedBy ??= by;
      r.abort.abort();
    }
    const left = [...recovering.values()].filter((r) => only === null || r.projectId === only);
    await Promise.all([...runs.map((r) => r.settled), ...left.map((r) => r.done)]);
  }

  return {
    async billing(projectId, suiteKey, accountId) {
      const project = getProject(state.db, projectId);
      const suite = suiteOf(projectId, suiteKey);
      return billingOf(project, suite, accountId, await lastCostUsd(project, suiteKey));
    },

    async preview(projectId, suiteKey, picked = []) {
      const project = getProject(state.db, projectId);
      const suite = suiteOf(projectId, suiteKey);
      const refused =
        refusalOf(suite, project, null) ?? (picked.length > 0 ? pickRefusal(suite, picked) : null);
      const live = suite.live;
      const lastRunCostUsd = await lastCostUsd(project, suiteKey);
      return {
        suiteKey,
        suiteLabel: suite.label ?? null,
        command: suite.liveCommand ?? '',
        stopCommand: live?.stopCommand ?? null,
        docker: live?.docker ?? false,
        hosts: live?.hosts ?? [],
        envFiles: live?.envFiles ?? [],
        loopback: (live?.loopback ?? false) && project.sandboxLoopback,
        loopbackAsked: live?.loopback ?? false,
        timeoutMinutes: live?.timeoutMinutes ?? 0,
        models: live?.models ?? null,
        lastRunCostUsd,
        previewHash: previewHash(suite, project, picked),
        refusal: refused?.refusal ?? null,
        running: refused?.running ? viewOf(refused.running) : null,
      };
    },

    async start(projectId, suiteKey, shown, opts = {}) {
      const picked = opts.models ?? [];
      const sweepId = opts.sweepId ?? null;
      const first = getProject(state.db, projectId);
      const cost = await lastCostUsd(first, suiteKey);
      // The account is settled, and a live-spend account's usage read, before anything is written: a cap 10db
      // can't count from a known start is refused below, once the run is otherwise allowed.
      // A plain Run hands the billed account's key to a suite that takes one; a sweep's step bills nothing.
      const firstSuite = suiteOf(projectId, suiteKey);
      const handed = opts.billing === undefined ? null : handedKey(firstSuite);
      const account =
        opts.billing === undefined
          ? null
          : accountFor(billable(firstSuite), first, opts.billing.accountId);
      // Only a key whose spend 10db reads as the run goes can hold a cap.
      const capUsd =
        account?.spend === EvalLiveSpend.Live
          ? (opts.billing?.capUsd ?? defaultCapUsd(cost))
          : null;
      // The key is read once: it is both what the command spends and what the meter reads.
      const accountKey =
        account !== null && (handed !== null || capUsd !== null) ? await keyOf(account.id) : null;
      let meter: LiveMeter | null = null;
      let unreadable = false;
      if (account !== null && capUsd !== null) {
        const baselineUsd =
          accountKey === null ? null : await usageOf(accountKey, KEY_LIMIT_READ_MS);
        if (accountKey === null || baselineUsd === null) unreadable = true;
        else meter = { key: accountKey, baselineUsd, capUsd };
      }
      // Nothing below awaits before the run is registered, so a stop that comes during the reads above, or
      // after, finds the run or refuses it: nothing starts once the daemon or the project is stopping.
      if (closed) throw new EvalLiveRefused(EvalLiveRefusal.Busy, REFUSAL_TEXT.shuttingDown);
      const project = getProject(state.db, projectId);
      if (project.archivedAt !== null)
        throw new EvalLiveRefused(EvalLiveRefusal.Busy, REFUSAL_TEXT.archived);
      const suite = suiteOf(projectId, suiteKey);
      const refused = refusalOf(suite, project, sweepId);
      if (refused !== null)
        throw new EvalLiveRefused(refused.refusal, REFUSAL_TEXT[refused.refusal]);
      // The env value comes from the picks alone, checked against what the suite accepts, before a row exists.
      const modelEnv =
        picked.length === 0
          ? undefined
          : suite.live?.models === undefined
            ? undefined
            : { name: suite.live.models.env, value: modelEnvValue(suite.live.models, picked) };
      if (picked.length > 0 && modelEnv === undefined)
        throw new EvalLiveRefused(EvalLiveRefusal.NoModels, REFUSAL_TEXT[EvalLiveRefusal.NoModels]);
      if (previewHash(suite, project, picked) !== shown) {
        throw new EvalLiveRefused(
          EvalLiveRefusal.ManifestChanged,
          REFUSAL_TEXT[EvalLiveRefusal.ManifestChanged],
        );
      }
      const live = suite.live;
      const command = suite.liveCommand;
      // Refused above when either is missing.
      if (live === undefined || command === undefined)
        throw new EvalLiveRefused(EvalLiveRefusal.NoLive, REFUSAL_TEXT[EvalLiveRefusal.NoLive]);
      // The account was picked for the key the shown suite takes; a key changed since is a changed suite.
      if (JSON.stringify(handedKey(suite)) !== JSON.stringify(handedKey(firstSuite)))
        throw new EvalLiveRefused(
          EvalLiveRefusal.ManifestChanged,
          REFUSAL_TEXT[EvalLiveRefusal.ManifestChanged],
        );
      if (handed !== null && account === null)
        throw new EvalLiveRefused(
          EvalLiveRefusal.NoAccount,
          REFUSAL_TEXT[EvalLiveRefusal.NoAccount],
        );
      if (unreadable)
        throw new EvalLiveRefused(
          EvalLiveRefusal.SpendUnreadable,
          REFUSAL_TEXT[EvalLiveRefusal.SpendUnreadable],
        );
      if (handed !== null && accountKey === null)
        throw new EvalLiveRefused(EvalLiveRefusal.NoAccount, KEY_UNREADABLE_TEXT);
      const secretEnv =
        handed === null || accountKey === null
          ? undefined
          : { name: handed.env, value: accountKey };
      const ledger = openLedger();
      if (ledger === null)
        throw new EvalLiveRefused(
          EvalLiveRefusal.NoSandbox,
          REFUSAL_TEXT[EvalLiveRefusal.NoSandbox],
        );
      const id = mintId('EvalLiveRun');
      let row: EvalLiveRunRow | null;
      const sweep = { ended: false };
      try {
        row = state.write((ctx) => {
          // A step starts only while its sweep still runs, in the write that inserts it: a Stop or a daemon
          // stop that ended the sweep first leaves no paid run behind.
          if (sweepId !== null && getEvalSweep(ctx.tx, sweepId)?.state !== EvalSweepState.Running) {
            sweep.ended = true;
            return null;
          }
          const inserted = insertEvalLiveRun(ctx, {
            id,
            projectId,
            suiteKey,
            command,
            stopCommand: live.stopCommand ?? null,
            previewHash: shown,
            docker: live.docker,
            hostsJson: JSON.stringify(live.hosts),
            envFilesJson: JSON.stringify(live.envFiles),
            costShownUsd: cost,
            logPath: join(deps.dataDir, 'logs', 'evals', `${id}.log`),
            modelsJson: picked.length === 0 ? null : JSON.stringify(picked),
            sweepId,
            accountId: account?.id ?? null,
            spendMode: account?.spend ?? null,
            capUsd,
            spentUsd: meter === null ? null : 0,
          });
          if (inserted !== null) announce(ctx, inserted, EvalLiveRunState.Running);
          return inserted;
        });
      } catch (error) {
        await ledger.end();
        throw error;
      }
      if (row === null) {
        await ledger.end();
        if (sweep.ended) throw new EvalLiveRefused(EvalLiveRefusal.Busy, SWEEP_ENDED_TEXT);
        throw new EvalLiveRefused(EvalLiveRefusal.Busy, REFUSAL_TEXT[EvalLiveRefusal.Busy]);
      }
      const started = row;
      const abort = new AbortController();
      let settle: () => void = () => undefined;
      const run: ActiveRun = {
        projectId,
        abort,
        endedBy: null,
        failure: null,
        decided: false,
        settled: new Promise<void>((resolve) => {
          settle = resolve;
        }),
        poll: null,
      };
      active.set(id, run);
      void execute(started, project, suite, ledger, run, modelEnv, secretEnv, meter)
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          deps.logger.error({ runId: id, err: message }, 'a live eval run could not be settled');
          // The row must not stay running: it would hold the project busy until the next start.
          try {
            end(started, EvalLiveRunState.Failed, { exitCode: null, tail: message }, false);
          } catch (again) {
            deps.logger.error(
              { runId: id, err: again instanceof Error ? again.message : String(again) },
              'could not record a live eval run’s end',
            );
          }
        })
        .finally(() => {
          run.decided = true;
          run.poll?.cancel();
          run.poll = null;
          active.delete(id);
          settle();
          settledBy(id, opts.onSettled);
        });
      return dtoOf(state.db, started);
    },

    // Answers once the abort is sent: the run's own end, and its stop command, settle in the background.
    stop(projectId, runId) {
      const found = active.get(runId);
      const run = found?.projectId === projectId ? found : undefined;
      if (run === undefined) return Promise.reject(new NotFoundError('running eval run', runId));
      if (!run.decided) {
        run.endedBy ??= EvalLiveRunState.Stopped;
        run.abort.abort();
        // Every window shows the run as stopping before it settles.
        const row = getEvalLiveRun(state.db, runId);
        if (row !== null) {
          state.write((ctx) => {
            announce(ctx, row, EvalLiveRunState.Running);
          });
        }
      }
      return Promise.resolve();
    },

    list(projectId, suiteKey) {
      return listEvalLiveRuns(state.db, projectId, suiteKey, RECENT_RUNS).map(viewOf);
    },

    recoverAtStart() {
      const rows = state.write((ctx) => {
        const interrupted = interruptRunningEvalLiveRuns(ctx);
        for (const row of interrupted) {
          announce(ctx, row, EvalLiveRunState.Interrupted);
          ctx.emit({
            type: EventType.ProjectChanged,
            entityType: 'project',
            entityId: row.projectId,
          });
        }
        return interrupted;
      });
      // The stop commands can take minutes: they run after start, tracked, and a new Run is refused busy until they settle.
      for (const row of rows) {
        if (row.stopCommand === null) continue;
        const done = stopLeftBy(row)
          .catch((error: unknown) => {
            deps.logger.warn(
              { runId: row.id, err: error instanceof Error ? error.message : String(error) },
              'could not stop what an interrupted live eval left running',
            );
          })
          .finally(() => {
            recovering.delete(row.id);
          });
        recovering.set(row.id, { projectId: row.projectId, done });
      }
      return Promise.resolve();
    },

    stopAll: () => endAll(EvalLiveRunState.Interrupted, null),
    stopProject: (projectId) => endAll(EvalLiveRunState.Interrupted, projectId),
  };
}
