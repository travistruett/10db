import { realpath } from 'node:fs/promises';
import { EvidenceKind, type WorkstreamId } from '@10db/contracts';
import {
  getWorkstreamRow,
  newestEvidenceOfKind,
  projectGateVerdicts,
  type DbReader,
} from '@10db/db';
import type { Clock } from '../clock';
import {
  failureSignature,
  infraLineOf,
  landedRunOf,
  readStepLog,
  TIMEOUT_LINE,
  type GateFacts,
  type GateFactsInput,
  type GateFileFacts,
  type GateStepFailure,
} from '../delivery';
import type { Git } from '../git';
import { unownedFixBlocked } from './gate-fix-blocked';
import { namedGateFiles } from './gate-foreign-failure';
import { foreignOwner, type GateHoldOf } from './gate-foreign-owner';
import { infraPeers, type InfraPeers } from './gate-infra-peers';

/** The most of a failing step's log read for the files it names. */
const LOG_BYTES_MAX = 256 * 1024;

type FactsGit = Pick<
  Git,
  | 'changedPaths'
  | 'secretPaths'
  | 'head'
  | 'lastCommitOf'
  | 'commitsSince'
  | 'commitMessagesSince'
  | 'filesChangedBetween'
>;

async function readCapped(step: GateStepFailure): Promise<string> {
  return ((await readStepLog(step)) ?? '').slice(-LOG_BYTES_MAX);
}

/**
 * Resolves what `gateBlame` reads about a failed gate: which files its output names that someone else
 * wrote, who can still settle each, whether each one's last writer passed its gate after writing it with no
 * other run writing since, and whether another run of the project hit the same crash within the hour.
 * Anything git or the database cannot say reads as "no one passed, no one owns": the run's own failure.
 */
export async function gateFacts(
  deps: {
    readonly db: DbReader;
    readonly git: FactsGit;
    readonly clock: Clock;
    readonly holdOf: GateHoldOf;
  },
  input: GateFactsInput,
): Promise<GateFacts> {
  const { db, git } = deps;
  const own = new Set(input.ownFiles);
  const head = await git.head(input.checkout);
  let uncommitted: string[] = [];
  let committed: string[] = [];
  if (input.scope === 'folder') {
    const changed = await git.changedPaths(input.checkout).catch(() => []);
    const secret = new Set(await git.secretPaths(input.checkout, changed).catch(() => []));
    uncommitted = changed.filter((p) => !secret.has(p) && !own.has(p));
    committed =
      input.startHead === null
        ? []
        : (
            await git.filesChangedBetween(input.checkout, input.startHead, head).catch(() => [])
          ).filter((p) => !own.has(p));
  }
  const candidates =
    input.scope === 'folder'
      ? [...new Set([...uncommitted, ...committed])]
      : input.baseChanged.filter((p) => !own.has(p));
  const logs = await Promise.all(input.steps.map(readCapped));
  const { foreign, ownNamed } = namedGateFiles({
    output: [input.tail, ...logs].join('\n'),
    failingTestFiles: input.steps.flatMap((s) => s.tests.map((t) => t.file)),
    foreign: candidates,
    own: input.ownFiles,
    roots: [input.checkout, await realpath(input.checkout).catch(() => input.checkout)],
  });
  const writer = writerCheck(deps, input, head, new Set(uncommitted));
  const named: GateFileFacts[] = [];
  for (const path of foreign) {
    named.push({
      path,
      owner: input.scope === 'folder' ? foreignOwner(db, input.row, [path], deps.holdOf) : null,
      writerPassed: input.scope === 'folder' && (await writer(path)),
    });
  }
  // Read whatever the output names: a dropped connection fails every test that was running.
  const infra = input.timedOut ? null : infraLineOf(input.tail);
  const line = input.timedOut ? TIMEOUT_LINE : infra;
  const peers: InfraPeers =
    line === null
      ? { seen: [], latest: [] }
      : infraPeers(db, {
          projectId: input.row.projectId,
          ownTaskIds: input.ownTaskIds,
          command: input.command,
          line,
          now: deps.clock.now(),
        });
  const signature = failureSignature(input.steps, input.tail);
  const paths = named.map((f) => f.path).sort();
  const fixBlocked =
    paths.length > 0 &&
    unownedFixBlocked(
      db,
      deps.holdOf,
      { ...input.row, claims: input.heldClaims },
      // The signature the fix task is filed under, as `gateBlame` spells it.
      { signature: signature ?? paths.join('\n'), paths },
    );
  return {
    scope: input.scope,
    timedOut: input.timedOut,
    named,
    ownNamed,
    baseChanged: input.baseChanged,
    signature,
    infra,
    infraSeenElsewhere: peers.seen.length > 0,
    infraPeers: peers.latest,
    rerunUsed: input.rerunUsed,
    fixBlocked,
  };
}

/**
 * Whether a committed file's last writer was another run whose gate after that write passed, and no
 * other run wrote since. Otherwise the passing gate proves little (a third run's change, a commit made
 * outside the commit tool, or a gate scoped to its writer's own files).
 */
function writerCheck(
  deps: { readonly db: DbReader; readonly git: FactsGit },
  input: GateFactsInput,
  head: string,
  uncommitted: ReadonlySet<string>,
): (path: string) => Promise<boolean> {
  const bySha = new Map<string, Promise<boolean>>();
  const mine = new Set(input.ownTaskIds);
  /**
   * The runs whose gate ran with the commit in it, or whose landing it is: a lane run's work reaches
   * the folder as a new commit after its gate passed, which only its message traces back.
   */
  const writersOf = async (sha: string): Promise<Map<WorkstreamId, readonly string[]>> => {
    const writers = new Map<WorkstreamId, readonly string[]>();
    for (const v of projectGateVerdicts(deps.db, input.row.projectId, { sha })) {
      if (!mine.has(v.taskId)) writers.set(v.workstreamId, v.commitShas);
    }
    const [landing] = await deps.git
      .commitMessagesSince(input.checkout, `${sha}^`, sha)
      .catch(() => []);
    const landed = landing === undefined ? null : landedRunOf(landing.message);
    if (landed !== null && !writers.has(landed)) {
      const run = getWorkstreamRow(deps.db, landed);
      if (!mine.has(run.taskId)) writers.set(landed, []);
    }
    return writers;
  };
  const check = async (sha: string): Promise<boolean> => {
    if (uncommitted.size > 0) return false;
    const writers = await writersOf(sha);
    // The writer's latest gate is the one that counts: a later failure of it is the writer's own.
    const passed = [...writers.keys()].filter(
      (id) => newestEvidenceOfKind(deps.db, id, EvidenceKind.Gate)?.exitCode === 0,
    );
    if (passed.length === 0) return false;
    const theirs = passed.flatMap((id) => writers.get(id) ?? []);
    const since = await deps.git.commitsSince(input.checkout, sha, head);
    const known = new Set([...theirs, ...input.ownShas]);
    return since.every((c) => known.has(c));
  };
  return async (path) => {
    if (uncommitted.has(path)) return false;
    const sha = await deps.git.lastCommitOf(input.checkout, path).catch(() => null);
    if (sha === null || input.ownShas.includes(sha)) return false;
    let found = bySha.get(sha);
    if (found === undefined) {
      found = check(sha).catch(() => false);
      bySha.set(sha, found);
    }
    return found;
  };
}
