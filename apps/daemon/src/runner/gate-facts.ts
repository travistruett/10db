import { readFile } from 'node:fs/promises';
import { EvidenceKind, type WorkstreamId } from '@10db/contracts';
import {
  getProject,
  getWorkstreamRow,
  newestEvidenceOfKind,
  projectGateVerdicts,
  type DbReader,
} from '@10db/db';
import type { Clock } from '../clock';
import {
  failureSignature,
  infraLineOf,
  infraSignature,
  landedRunOf,
  TIMEOUT_LINE,
  unownedFixAreas,
  type GateFacts,
  type GateFactsInput,
  type GateFileFacts,
} from '../delivery';
import type { Git } from '../git';
import { namedGateFiles } from './gate-foreign-failure';
import { foreignOwner } from './gate-foreign-owner';

/** The most of a failing step's log read for the files it names. */
const LOG_BYTES_MAX = 256 * 1024;
/** How far back another run's crash counts as the same crash. */
export const INFRA_MEMORY_MS = 60 * 60 * 1000;
/** A gate that ran past its limit records this exit code. */
const TIMEOUT_EXIT = 124;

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

async function readCapped(path: string | null): Promise<string> {
  if (path === null) return '';
  const text = await readFile(path, 'utf8').catch(() => '');
  return text.slice(-LOG_BYTES_MAX);
}

/**
 * Resolves what `gateBlame` reads about a failed gate: which files its output names that someone else
 * wrote, who can still settle each, whether each one's last writer passed its gate after writing it with no
 * other run writing since, and whether another run of the project hit the same crash within the hour.
 * Anything git or the database cannot say reads as "no one passed, no one owns": the run's own failure.
 */
export async function gateFacts(
  deps: { readonly db: DbReader; readonly git: FactsGit; readonly clock: Clock },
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
  const logs = await Promise.all(input.steps.map((s) => readCapped(s.logPath)));
  const { foreign, ownNamed } = namedGateFiles({
    output: [input.tail, ...logs].join('\n'),
    failingTestFiles: input.steps.flatMap((s) => s.tests.map((t) => t.file)),
    foreign: candidates,
    own: input.ownFiles,
  });
  const writer = writerCheck(deps, input, head, new Set(uncommitted));
  const named: GateFileFacts[] = [];
  for (const path of foreign) {
    named.push({
      path,
      owner: input.scope === 'folder' ? foreignOwner(db, input.row, [path]) : null,
      writerPassed: input.scope === 'folder' && (await writer(path)),
    });
  }
  // Read whatever the output names: a dropped connection fails every test that was running.
  const infra = input.timedOut ? null : infraLineOf(input.tail);
  const line = input.timedOut ? TIMEOUT_LINE : infra;
  const held = new Set(input.heldAreas);
  const fixAreas =
    held.size === 0 || named.length === 0
      ? []
      : unownedFixAreas(
          getProject(db, input.row.projectId),
          named.map((f) => f.path),
        );
  return {
    scope: input.scope,
    timedOut: input.timedOut,
    named,
    ownNamed,
    baseChanged: input.baseChanged,
    signature: failureSignature(input.steps, input.tail),
    infra,
    infraPeers: line === null ? [] : infraPeers(deps, input, line),
    rerunUsed: input.rerunUsed,
    fixBlocked: fixAreas.some((a) => held.has(a)),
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

/** The other runs of the project whose gate failed the same infrastructure way within the hour. */
function infraPeers(
  deps: { readonly db: DbReader; readonly clock: Clock },
  input: GateFactsInput,
  line: { readonly id: string; readonly label: string },
): WorkstreamId[] {
  const since = new Date(deps.clock.now().getTime() - INFRA_MEMORY_MS).toISOString();
  const wanted = infraSignature(line, input.command);
  const mine = new Set(input.ownTaskIds);
  const peers = projectGateVerdicts(deps.db, input.row.projectId, { since }).filter((v) => {
    if (mine.has(v.taskId) || v.exitCode === null || v.exitCode === 0) return false;
    if (line.id === TIMEOUT_LINE.id) {
      return v.exitCode === TIMEOUT_EXIT && v.command === input.command;
    }
    const found = infraLineOf(v.summary);
    return found !== null && infraSignature(found, input.command) === wanted;
  });
  return [...new Set(peers.map((v) => v.workstreamId))];
}
