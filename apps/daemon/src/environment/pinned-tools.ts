import { join } from 'node:path';
import { z } from 'zod';
import { outboundFetch } from '../outbound';
import { defaultDataDir } from '../runtime-files';
import { fetchAgentChecks, verdictOf, type AgentChecks, type FetchChecks } from './agent-checks';
import { AGENT_PINS, agentRelease, AgentTool, type AgentPin } from './agent-pins';
import {
  decideUpdate,
  effectiveRelease,
  fetchRegistryIntegrity,
  isNewerRelease,
  majorOf,
  NO_UPDATES,
  readUpdates,
  RegistryDocumentError,
  UpdateDecision,
  writeUpdates,
  type FetchIntegrity,
  type ToolUpdates,
} from './agent-updates';
import {
  downloadFile,
  ensurePinned,
  extractWithTar,
  PinnedDownloadError,
  PinnedToolError,
  prunePinned,
  type InstallDeps,
} from './pinned-install';
import type { ProbeResult } from './system-check';

/** How often upstream is asked for its newest release: well inside the day the builder is promised. */
export const RELEASE_CHECK_MS = 6 * 60 * 60_000;
const LATEST_TIMEOUT_MS = 15_000;
/** Claude Code's own updater must never replace what a lane runs; this is the switch it documents. */
export const AUTOUPDATE_OFF = { DISABLE_AUTOUPDATER: '1' } as const;
/** An adopted release that crashes this many sessions before one goes well is set aside for the copy before it. */
export const CRASHES_BEFORE_ROLLBACK = 3;
/** The reason a release that crashed its first sessions is set aside with; it reads after "because". */
export const CRASHED_SESSIONS = 'it kept crashing sessions';

/**
 * What a session's end says about the copy it ran on. `proved`: a turn finished, or the session completed.
 * `crashed`: it ended in an error, or failed to start before its prompt was handed over (a copy that can't
 * start a session ends that way). `neutral`: it says nothing about the copy (stopped, rate limited, refused
 * for a cause the agent named after the prompt).
 */
export const CopyVerdict = { Proved: 'proved', Crashed: 'crashed', Neutral: 'neutral' } as const;
export type CopyVerdict = (typeof CopyVerdict)[keyof typeof CopyVerdict];

export const AgentState = { Fetching: 'fetching', Ready: 'ready', Refused: 'refused' } as const;
export type AgentState = (typeof AgentState)[keyof typeof AgentState];

/** One agent CLI as the daemon runs it. */
export interface AgentStatus {
  readonly tool: AgentTool;
  readonly label: string;
  /** The reviewed release in the repository: the floor, and the major 10db runs. */
  readonly pinned: string;
  /** The release new sessions run on: the pin, or a later one of its major 10db adopted by itself. */
  readonly running: string;
  readonly state: AgentState;
  /** The executable, once ready. */
  readonly path: string | null;
  /** What `--version` printed, once ready. */
  readonly version: string | null;
  /** Why the copy was refused, or could not be fetched. */
  readonly problem: string | null;
  /** The newest upstream release of the same major, when it is newer than the one running. */
  readonly newerRelease: string | null;
  /** The newest upstream release when it is a new major, which only a reviewed 10db update brings. */
  readonly newerMajor: string | null;
  /** When the running release was adopted by itself; null while the pin runs. */
  readonly lastUpdatedAt: string | null;
  /** A release that failed a check or kept crashing sessions, and why; it is not tried again on its own. */
  readonly setAside: { readonly version: string; readonly reason: string } | null;
}

/**
 * What 10db's account check made of a release before any session runs on it. `unreachable` marks a check
 * that could not be made (the provider did not answer), which is no verdict on the release.
 */
type TrialVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string; readonly unreachable?: true };
/** Runs the account check on the copy at `path`, before new sessions use it. */
export type AgentTrial = (tool: AgentTool, path: string) => Promise<TrialVerdict>;

/** What adopting a release needs from the daemon once it is up: the builder's switch and the account check. */
export interface AgentUpdateLink {
  readonly autoUpdate: () => boolean;
  readonly trial: AgentTrial;
}

/** What the daemon exposes of its agent CLIs: their status now, and a try again for those not ready. */
export interface AgentTools {
  statuses(): readonly AgentStatus[];
  /**
   * Starts fetching or checking again every copy that is not ready (a refused copy is removed and
   * fetched afresh; one already fetching is left to finish), and asks upstream for its newest release.
   * Resolves once that answer is in, without waiting for the downloads.
   */
  retry(): Promise<void>;
  /**
   * Lets newer releases be adopted, under the builder's switch and after the account check, and asks
   * upstream right away. Until it is called, nothing is adopted.
   */
  connect(link: AgentUpdateLink): Promise<void>;
  /** Forgets a set-aside release of `tool`, so it is fetched and checked again, and retries. */
  fetchAgain(tool: AgentTool): Promise<void>;
}

export type FetchLatest = (url: string) => Promise<string>;
export type PinnedProbe = (
  path: string,
  env: Readonly<Record<string, string>>,
  timeoutMs: number,
) => Promise<ProbeResult>;

/**
 * The waits of the `--version` attempts, in order. A big binary's first run after an update or under load
 * can be slow (the system scans it), so the second attempt waits far longer than the first.
 */
export const PROBE_TIMEOUTS_MS: readonly number[] = [5_000, 30_000];
/** How soon a copy refused only because it would not run is probed again, until it runs. */
export const PROBE_RECHECK_MS = 3 * 60_000;

/** A copy that failed its checksum is refused for good; one that merely would not run may run on the next try. */
class ProbeFailedError extends PinnedToolError {}

const LatestDocument = z.object({ version: z.string() });

export const fetchLatestVersion: FetchLatest = async (url) => {
  const response = await outboundFetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(LATEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${url} answered ${String(response.status)}`);
  return LatestDocument.parse(await response.json()).version;
};

/**
 * Where the live tests keep their pinned copies: a tools folder of their own beside the app's, so a
 * live test of a newer pin never touches the copy the running app runs, and the app never prunes theirs.
 */
export function liveTestDataDir(): string {
  return join(defaultDataDir(), 'live-tests');
}

/**
 * The copy of `release` under `liveTestDataDir()`, fetched and verified against its checksum if need
 * be. Nothing else in that folder is removed.
 */
export function ensureRelease(release: AgentPin): Promise<string> {
  return ensurePinned(liveTestDataDir(), release, {
    download: downloadFile,
    extract: extractWithTar,
  });
}

/** The pinned copy of `tool`. The live tests run on it, so a pin is verified on the release it names. */
export function ensureAgent(tool: AgentTool): Promise<string> {
  return ensureRelease(AGENT_PINS[tool]);
}

/**
 * The copy a live test runs on: release `version` of `tool`, checked against the checksum the registry
 * records for it, or the pin when no version is named. CI tries npm's newest release this way before the
 * daemon adopts it.
 */
export async function ensureLiveAgent(tool: AgentTool, version?: string): Promise<string> {
  if (version === undefined) return ensureAgent(tool);
  const sha512 = await fetchRegistryIntegrity(tool, version);
  return ensureRelease({ ...agentRelease(tool, version, sha512), label: AGENT_PINS[tool].label });
}

export interface PinnedToolsOptions {
  readonly dataDir: string;
  readonly pins?: Readonly<Record<AgentTool, AgentPin>>;
  /** A path run in place of the pinned copy (`TENDB_CLAUDE_PATH`): nothing is fetched or checked for it. */
  readonly overrides?: Partial<Record<AgentTool, string>>;
  readonly install?: InstallDeps;
  readonly probe: PinnedProbe;
  readonly fetchLatest?: FetchLatest;
  /** The checksum npm records for a release's download, which a release adopted by itself must match. */
  readonly fetchIntegrity?: FetchIntegrity;
  /** CI's verdicts on the releases it tried (`agent-checks.ts`); a release it failed is not adopted. */
  readonly fetchChecks?: FetchChecks;
  readonly releaseCheckMs?: number;
  /** The wait of each `--version` attempt; a copy is refused when the last one fails. */
  readonly probeTimeoutsMs?: readonly number[];
  /** How soon a copy refused for not running is probed again. */
  readonly probeRecheckMs?: number;
}

export interface RunningAgentTools extends AgentTools {
  /** Resolves once every copy has been fetched or refused, and every release check and adoption is done. */
  settled(): Promise<void>;
  /**
   * A session that ran on `path` has ended, and `end` is what that says about the copy. A release adopted
   * by itself that crashes `CRASHES_BEFORE_ROLLBACK` sessions before one goes well is set aside, and the
   * copy before it runs again; the count and the session that went well are kept across restarts.
   */
  sessionEnded(tool: AgentTool, path: string, end: CopyVerdict): void;
  stop(): void;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Fetches and verifies the copy of each agent CLI in the background, and keeps asking upstream for its
 * newest release. A later release of the pin's major is fetched, checked against the registry's
 * checksum, run and tried on an account, then used for new sessions; sessions already running keep
 * the copy they started on. Sessions that start before a copy is ready end with the status's reason.
 */
export function startPinnedTools(options: PinnedToolsOptions): RunningAgentTools {
  const pins = options.pins ?? AGENT_PINS;
  const install = options.install ?? { download: downloadFile, extract: extractWithTar };
  const fetchLatest = options.fetchLatest ?? fetchLatestVersion;
  const fetchIntegrity = options.fetchIntegrity ?? fetchRegistryIntegrity;
  const fetchChecks = options.fetchChecks ?? (() => fetchAgentChecks());
  const tools = Object.values(AgentTool);
  type CopyState = Pick<AgentStatus, 'state' | 'path' | 'version' | 'problem'>;
  const state = new Map<AgentTool, CopyState>();
  const latest = new Map<AgentTool, string>();
  const updates = readUpdates(options.dataDir);
  const updatesOf = (tool: AgentTool): ToolUpdates => updates[tool] ?? NO_UPDATES;
  // The release each tool's new sessions run on: a reviewed pin, or one adopted since.
  const releases = new Map<AgentTool, AgentPin>();
  for (const tool of tools) {
    releases.set(tool, effectiveRelease(pins[tool], updatesOf(tool).adopted));
    state.set(tool, { state: AgentState.Fetching, path: null, version: null, problem: null });
  }
  const releaseOf = (tool: AgentTool): AgentPin => releases.get(tool) ?? pins[tool];
  const isAdopted = (tool: AgentTool): boolean => releaseOf(tool) !== pins[tool];
  let link: AgentUpdateLink | null = null;

  const settle = (tool: AgentTool, next: Partial<CopyState>): void => {
    const current = state.get(tool);
    if (current) state.set(tool, { ...current, ...next });
  };

  // One write at a time, each of the whole state as it is then: two tools adopting at once would
  // otherwise race their renames, and the last to land could leave out the other's record.
  let writing: Promise<void> = Promise.resolve();
  const save = (tool: AgentTool, next: ToolUpdates): Promise<void> => {
    updates[tool] = next;
    const write = writing.then(() => writeUpdates(options.dataDir, updates));
    writing = write.catch(() => undefined);
    return write;
  };

  /** The copies a tool keeps: the one running, the one to go back to, and the reviewed pin's. */
  const keptBeside = (tool: AgentTool): AgentPin[] => {
    const fallback = updatesOf(tool).fallback;
    return isAdopted(tool) && fallback !== null
      ? [pins[tool], agentRelease(tool, fallback.version, fallback.sha512)]
      : [pins[tool]];
  };

  async function check(tool: AgentTool, replaceRefused: boolean): Promise<void> {
    const override = options.overrides?.[tool];
    const release = releaseOf(tool);
    try {
      const path =
        override ?? (await ensurePinned(options.dataDir, release, install, { replaceRefused }));
      const version = await probeWithRetry(path, release);
      if (override === undefined && !version.includes(release.version))
        throw new PinnedToolError(
          release,
          `${path} reports "${version}", which is not ${release.version}`,
        );
      // Only the daemon's own verified copy lets an older release go.
      if (override === undefined) await prunePinned(options.dataDir, release, keptBeside(tool));
      settle(tool, { state: AgentState.Ready, path, version, problem: null });
    } catch (error) {
      const refusal =
        error instanceof PinnedToolError ? error : new PinnedToolError(release, messageOf(error));
      settle(tool, {
        state: AgentState.Refused,
        path: null,
        version: null,
        problem: refusal.message,
      });
      if (refusal instanceof ProbeFailedError) scheduleRecheck(tool);
    }
  }

  /** The version the copy printed; each attempt waits longer, and the last failure's reason is what the refusal says. */
  async function probeWithRetry(path: string, release: AgentPin): Promise<string> {
    let reason = 'no attempt was made';
    for (const timeoutMs of options.probeTimeoutsMs ?? PROBE_TIMEOUTS_MS) {
      const result = await options.probe(
        path,
        { PATH: '/usr/bin:/bin', ...AUTOUPDATE_OFF },
        timeoutMs,
      );
      if (result.ok) return result.version;
      reason = result.reason;
    }
    throw new ProbeFailedError(release, `${path} does not run: --version failed: ${reason}`);
  }

  // A copy refused for not running is looked at again on its own, so a slow first run does not hold
  // every lane back until the builder presses Recheck.
  const rechecks = new Map<AgentTool, NodeJS.Timeout>();
  let stopped = false;
  function scheduleRecheck(tool: AgentTool): void {
    if (stopped || rechecks.has(tool)) return;
    const timer = setTimeout(() => {
      rechecks.delete(tool);
      if (state.get(tool)?.state === AgentState.Refused) void prepare(tool);
    }, options.probeRecheckMs ?? PROBE_RECHECK_MS);
    timer.unref();
    rechecks.set(tool, timer);
  }

  // One fetch, check or adoption per tool at a time: a second would race the first for the same folder.
  const inFlight = new Map<AgentTool, Promise<void>>();
  function exclusive(tool: AgentTool, work: () => Promise<void>): Promise<void> {
    const running = inFlight.get(tool);
    if (running) return running;
    const next = work().finally(() => {
      inFlight.delete(tool);
    });
    inFlight.set(tool, next);
    return next;
  }

  /** Runs `work` under the tool's lock once the work holding it now is done, rather than in its place. */
  async function afterInFlight(tool: AgentTool, work: () => Promise<void>): Promise<void> {
    for (let held = inFlight.get(tool); held; held = inFlight.get(tool))
      await held.catch(() => undefined);
    await exclusive(tool, work);
  }

  function prepare(tool: AgentTool, replaceRefused = false): Promise<void> {
    const running = inFlight.get(tool);
    if (running) return running;
    settle(tool, { state: AgentState.Fetching });
    return exclusive(tool, () => check(tool, replaceRefused));
  }

  // CI's verdicts as last read; a feed that can't be read leaves them as they were.
  let checks: AgentChecks | null = null;
  async function checkReleases(): Promise<void> {
    await Promise.all([
      ...tools.map(async (tool) => {
        try {
          latest.set(tool, await fetchLatest(pins[tool].latestUrl));
        } catch {
          // Upstream can't be reached: the last answer stands.
        }
      }),
      fetchChecks()
        .then((read) => {
          if (read !== null) checks = read;
        })
        .catch(() => undefined),
    ]);
  }

  // A held release the builder asked to fetch again (Fetch It Again): it is tried like any other.
  const holdLifted = new Map<AgentTool, string>();

  /**
   * npm's newest release of `tool` when CI's live test failed it, and why. A later passing run lifts it,
   * and so does the builder's Fetch It Again.
   */
  const heldOf = (
    tool: AgentTool,
  ): { readonly version: string; readonly reason: string } | null => {
    const version = latest.get(tool) ?? null;
    const verdict = verdictOf(checks, tool, version);
    if (version === null || verdict === null || verdict.ok || holdLifted.get(tool) === version)
      return null;
    const tests = verdict.failed.length > 0 ? verdict.failed.join('; ') : `see ${verdict.run}`;
    return { version, reason: `CI's live test of ${version} failed: ${tests}` };
  };

  /** The hold as a set-aside note: only for a release of the pin's major newer than the one running. */
  const heldNote = (tool: AgentTool, running: string): ReturnType<typeof heldOf> => {
    const held = heldOf(tool);
    return held !== null &&
      isNewerRelease(held.version, running) &&
      majorOf(held.version) === majorOf(pins[tool].version)
      ? held
      : null;
  };

  const decisionOf = (tool: AgentTool) =>
    decideUpdate({
      running: releaseOf(tool).version,
      pin: pins[tool].version,
      latest: latest.get(tool) ?? null,
      setAside: updatesOf(tool).setAside?.version ?? null,
      held: heldOf(tool)?.version ?? null,
    });

  /**
   * Fetches `version`, checks it against the registry's checksum, runs it and tries it on an account;
   * only then do new sessions use it. A failed check sets the release aside and leaves the copy as it
   * was. A check that could not be made (the registry, the download or the account can't be reached)
   * says nothing about the release: it is left for the next poll.
   */
  async function adopt(tool: AgentTool, version: string, trial: AgentTrial): Promise<void> {
    const previous = releaseOf(tool);
    const at = new Date().toISOString();
    let adopted: { readonly release: AgentPin; readonly path: string; readonly printed: string };
    try {
      let sha512: string;
      try {
        sha512 = await fetchIntegrity(tool, version);
      } catch (error) {
        if (!(error instanceof RegistryDocumentError)) return;
        const unread = { ...agentRelease(tool, version, ''), label: pins[tool].label };
        throw new PinnedToolError(
          unread,
          `the registry's checksum for its download can't be used: ${error.message}`,
        );
      }
      const release = { ...agentRelease(tool, version, sha512), label: pins[tool].label };
      const path = await ensurePinned(options.dataDir, release, install, { replaceRefused: true });
      const printed = await probeWithRetry(path, release);
      if (!printed.includes(version))
        throw new PinnedToolError(release, `${path} reports "${printed}", which is not ${version}`);
      const verdict = await trial(tool, path);
      // The verified copy stays in its folder, so the next poll only repeats the account check.
      if (!verdict.ok && verdict.unreachable === true) return;
      if (!verdict.ok)
        throw new PinnedToolError(release, `the account check failed: ${verdict.reason}`);
      adopted = { release, path, printed };
    } catch (error) {
      // Only a refusal is a failed check; a download that did not arrive, or a folder that can't be
      // written, is tried again.
      if (!(error instanceof PinnedToolError) || error instanceof PinnedDownloadError) return;
      await save(tool, { ...updatesOf(tool), setAside: { version, reason: error.reason, at } });
      await prunePinned(options.dataDir, previous, keptBeside(tool));
      return;
    }
    await save(tool, {
      adopted: { version, sha512: adopted.release.sha512, at, proven: false, crashes: 0 },
      fallback: { version: previous.version, sha512: previous.sha512 },
      setAside: null,
    });
    releases.set(tool, adopted.release);
    settle(tool, {
      state: AgentState.Ready,
      path: adopted.path,
      version: adopted.printed,
      problem: null,
    });
    await prunePinned(options.dataDir, adopted.release, keptBeside(tool));
  }

  async function consider(tool: AgentTool): Promise<void> {
    const decision = decisionOf(tool);
    if (
      options.overrides?.[tool] !== undefined ||
      link === null ||
      decision.kind !== UpdateDecision.Adopt ||
      decision.version === null ||
      state.get(tool)?.state !== AgentState.Ready ||
      !link.autoUpdate()
    )
      return;
    const { version } = decision;
    const { trial } = link;
    await exclusive(tool, () => adopt(tool, version, trial));
  }

  async function considerAll(): Promise<void> {
    await Promise.all(
      tools.map(async (tool) => {
        try {
          await consider(tool);
        } catch {
          // A folder that can't be written: the copy running stays, and the next poll tries again.
        }
      }),
    );
  }

  /**
   * Goes back to the copy before `version`, a release that crashed its first sessions, and sets it aside.
   * Once `version` is no longer the adopted release (an earlier call went back already), it does nothing.
   */
  async function rollBack(tool: AgentTool, version: string): Promise<void> {
    const { adopted, fallback } = updatesOf(tool);
    if (adopted?.version !== version) return;
    const at = new Date().toISOString();
    // Back to the pin, unless the copy before was itself adopted by itself. That copy is taken as proven:
    // sessions ran on it until the newer one came, and a second rollback would set it aside in place of
    // the release that crashed, which the next poll would then fetch again.
    const back =
      fallback === null || effectiveRelease(pins[tool], fallback) === pins[tool]
        ? null
        : { ...fallback, at, proven: true, crashes: 0 };
    await save(tool, {
      adopted: back,
      fallback: null,
      setAside: { version: adopted.version, reason: CRASHED_SESSIONS, at },
    });
    releases.set(tool, effectiveRelease(pins[tool], back));
    settle(tool, { state: AgentState.Fetching, path: null, version: null });
    await check(tool, false);
  }

  let working: Promise<unknown> = Promise.all([
    ...tools.map((tool) => prepare(tool)),
    checkReleases(),
  ]);
  const timer = setInterval(() => {
    void retry();
  }, options.releaseCheckMs ?? RELEASE_CHECK_MS);
  timer.unref();

  function retry(): Promise<void> {
    const fetches = tools
      .filter((tool) => state.get(tool)?.state !== AgentState.Ready)
      .map((tool) => prepare(tool, state.get(tool)?.state === AgentState.Refused));
    const releasesChecked = checkReleases();
    const adoption = Promise.all([releasesChecked, ...fetches]).then(considerAll);
    working = Promise.all([working, adoption]);
    // A download can take minutes: the answer carries the release check, and says a copy is fetching.
    return releasesChecked;
  }

  return {
    statuses: () =>
      tools.flatMap((tool) => {
        const current = state.get(tool);
        if (!current) return [];
        const pin = pins[tool];
        const decision = decisionOf(tool);
        const { adopted, setAside } = updatesOf(tool);
        const running = releaseOf(tool).version;
        return [
          {
            tool,
            label: pin.label,
            pinned: pin.version,
            running,
            ...current,
            newerRelease: decision.kind === UpdateDecision.Adopt ? decision.version : null,
            newerMajor: decision.kind === UpdateDecision.NewerMajor ? decision.version : null,
            lastUpdatedAt: isAdopted(tool) ? (adopted?.at ?? null) : null,
            // A release a reviewed pin has since reached or passed is no longer worth a note or a card. A
            // release CI failed shows the same way while nothing was set aside here.
            setAside:
              setAside === null || !isNewerRelease(setAside.version, running)
                ? heldNote(tool, running)
                : { version: setAside.version, reason: setAside.reason },
          },
        ];
      }),
    retry,
    connect: (next) => {
      link = next;
      return retry();
    },
    fetchAgain: async (tool) => {
      const current = updatesOf(tool);
      const held = heldOf(tool);
      if (held !== null) holdLifted.set(tool, held.version);
      if (current.setAside !== null) await save(tool, { ...current, setAside: null });
      await retry();
    },
    sessionEnded: (tool, path, end) => {
      const current = updatesOf(tool);
      const { adopted } = current;
      // Only the copy adopted by itself and running now is watched, until a session on it goes well.
      if (
        end === CopyVerdict.Neutral ||
        options.overrides?.[tool] !== undefined ||
        !isAdopted(tool) ||
        adopted === null ||
        adopted.proven ||
        state.get(tool)?.path !== path
      )
        return;
      const next =
        end === CopyVerdict.Proved
          ? { ...adopted, proven: true }
          : { ...adopted, crashes: adopted.crashes + 1 };
      const { version } = adopted;
      const recorded = save(tool, { ...current, adopted: next }).then(() =>
        next.crashes >= CRASHES_BEFORE_ROLLBACK && !next.proven
          ? afterInFlight(tool, () => rollBack(tool, version))
          : undefined,
      );
      working = Promise.all([working, recorded.catch(() => undefined)]);
    },
    settled: async () => {
      // Work started while waiting (an adoption after a release check) is waited for too.
      let seen: Promise<unknown> | null = null;
      while (seen !== working) {
        seen = working;
        await seen;
      }
    },
    stop: () => {
      stopped = true;
      clearInterval(timer);
      for (const pending of rechecks.values()) clearTimeout(pending);
      rechecks.clear();
    },
  };
}
