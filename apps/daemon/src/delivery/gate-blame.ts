import type { TaskId, WorkstreamId } from '@10db/contracts';
import type { ClaimRequest, WorkstreamRow } from '@10db/db';
import type { GateStepFailure } from './gate-failures';
import { TIMEOUT_LINE, type InfraLine } from './gate-infra-lines';

/** What is read from git and the database to resolve a failed gate's `GateFacts`. */
export interface GateFactsInput {
  /** The run whose gate failed; at ship, a member of the batch. Its task is never an owner. */
  readonly row: Pick<WorkstreamRow, 'projectId' | 'taskId'> &
    Partial<Pick<WorkstreamRow, 'batchId'>>;
  /** Every task whose work the gate ran with, so none of them is "another task". */
  readonly ownTaskIds: readonly TaskId[];
  readonly checkout: string;
  readonly scope: 'folder' | 'copy';
  /** HEAD when the run started; commits and files since it are what others wrote meanwhile. */
  readonly startHead: string | null;
  readonly command: string;
  readonly tail: string;
  readonly steps: readonly GateStepFailure[];
  readonly timedOut: boolean;
  /** The files the run changed, and the commits it made. */
  readonly ownFiles: readonly string[];
  readonly ownShas: readonly string[];
  /** The files the base changed since the run started (a copy's). */
  readonly baseChanged: readonly string[];
  readonly rerunUsed: boolean;
  /** What the run claims while its gate runs; nothing at ship, where every member has finished. */
  readonly heldClaims: readonly ClaimRequest[];
}

/** Another task in the folder that can still settle a file a gate failed on. */
export interface GateOwner {
  readonly taskId: TaskId;
  readonly workstreamId: WorkstreamId;
  readonly title: string;
}

/** What is known of one file a failed gate named. */
export interface GateFileFacts {
  readonly path: string;
  /** A run that can still settle the file; null when none can. */
  readonly owner: GateOwner | null;
  /**
   * The file's last writer was another run whose gate after that write passed, and no other run has
   * written in the folder since.
   */
  readonly writerPassed: boolean;
}

/** Everything `gateBlame` reads, already resolved: it asks git and the database nothing. */
export interface GateFacts {
  /** The project's own folder, or a separate copy or worktree where other tasks' files arrive only by the base. */
  readonly scope: 'folder' | 'copy';
  readonly timedOut: boolean;
  /** The files the failure names that are not secret, with what is known of each. */
  readonly named: readonly GateFileFacts[];
  /** A named file is one the run (or, at ship, the batch) changed, or a failing test file of it is. */
  readonly ownNamed: boolean;
  /** The files the base changed since the run started. */
  readonly baseChanged: readonly string[];
  /** The failure's own signature, for the one fix task a failure gets; null when it can't be read. */
  readonly signature: string | null;
  /** The infrastructure line the output shows, whatever files it names; null for a timeout. */
  readonly infra: InfraLine | null;
  /** Another run of the project failed with the same infrastructure signature within the hour. */
  readonly infraSeenElsewhere: boolean;
  /** Of those runs, the ones whose newest gate verdict is that failure: they crashed and nothing since. */
  readonly infraPeers: readonly WorkstreamId[];
  /** This run's gate already ran again once for a crash or a timeout. */
  readonly rerunUsed: boolean;
  /**
   * The project's fix task for the named files needs a claim this run holds, or one a gate-held run
   * keeps, so a run waiting for it could wait for ever. Never at ship, which holds no claim.
   */
  readonly fixBlocked: boolean;
}

export type GateBlame =
  | { readonly kind: 'own'; readonly why: string }
  | {
      readonly kind: 'foreign';
      readonly owner: GateOwner;
      readonly paths: readonly string[];
    }
  | { readonly kind: 'unowned'; readonly paths: readonly string[]; readonly signature: string }
  | { readonly kind: 'base'; readonly paths: readonly string[] }
  | {
      readonly kind: 'infra';
      readonly line: InfraLine;
      /** 'once': the free rerun. 'timed': a shared failure, rerun on a timer with the run held. */
      readonly rerun: 'once' | 'timed';
      /**
       * The other runs that hit the line, for a timed rerun: one that crashed twice before this run
       * did was charged as its own, and belongs on the crash card with this one.
       */
      readonly peers?: readonly WorkstreamId[];
    };

function own(why: string): GateBlame {
  return { kind: 'own', why };
}

/**
 * Whom a failed gate is charged to. A crash or a timeout is read first: the output shows an
 * infrastructure line, or the check ran past its limit, so the files it names say nothing of who broke
 * them (a dropped database connection fails every test that was running). It reruns once for free; a
 * second one reruns on a timer only when another run of the project hit the same line within the hour,
 * and is otherwise the run's own (rows 6 and 7). Then the first row that matches wins:
 *
 * 1. a named file is the run's: its own;
 * 2. every named file has a run that can still settle it: foreign, held with no attempt;
 * 3. every named file's last writer passed its gate after writing it and no one wrote since: the run
 *    broke them (through a type or an import), its own;
 * 4. every named file has no owner and no passing gate behind it, in the project's own folder: unowned,
 *    unless no fix task could start for this run, or it would need a claim the run or a gate-held run keeps, where the two could wait on
 *    each other: then the run's own;
 * 5. every named file is one the base changed, in a copy: the base's;
 * 8. anything else, or output that can't be read: its own.
 *
 * Files of mixed classes fall to row 8, as a gate failure always has.
 */
export function gateBlame(facts: GateFacts): GateBlame {
  const line = facts.timedOut ? TIMEOUT_LINE : facts.infra;
  if (line !== null) {
    if (!facts.rerunUsed) return { kind: 'infra', line, rerun: 'once' };
    if (facts.infraSeenElsewhere) {
      return { kind: 'infra', line, rerun: 'timed', peers: facts.infraPeers };
    }
    return own(
      facts.timedOut
        ? 'the check timed out twice and no other run timed out the same way'
        : 'the check crashed again and no other run hit it',
    );
  }
  const files = facts.named;
  if (facts.ownNamed) return own('the failure names a file the run changed');
  if (files.length > 0) {
    const paths = files.map((f) => f.path).sort();
    const owners = files.map((f) => f.owner);
    const first = owners[0];
    if (first !== null && first !== undefined && owners.every((o) => o !== null)) {
      return { kind: 'foreign', owner: first, paths };
    }
    if (files.every((f) => f.writerPassed)) {
      return own('the files were good when their writer finished, so this run broke them');
    }
    if (facts.scope === 'folder' && files.every((f) => f.owner === null && !f.writerPassed)) {
      if (facts.fixBlocked) {
        return own('no fix task for the files could run while this run waits');
      }
      return { kind: 'unowned', paths, signature: facts.signature ?? paths.join('\n') };
    }
    if (facts.scope === 'copy' && files.every((f) => facts.baseChanged.includes(f.path))) {
      return { kind: 'base', paths };
    }
    return own('the failure blames files of more than one kind');
  }
  return own('the failure names no file and shows no infrastructure line');
}
