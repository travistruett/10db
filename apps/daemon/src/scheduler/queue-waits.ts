import {
  BatchState,
  ClaimKind,
  EventType,
  INSTALL_NOW_ENDS_WAIT,
  isTerminal,
  QUEUE_WAIT_LINE_MAX,
  QueueWaitKind,
  WorkstreamState,
  type BatchDto,
  type QueueWait,
  type QueueWaitClaim,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import type { DependencyWait, PrerequisiteEnd } from '@10db/db';
import type { Clock } from '../clock';
import type { CopyHolder } from '../delivery';
import type { StateStore } from '../events';
import { HoldKind, type HoldReason } from '../verify';

/** The other task and the files a gate that failed in a shared folder waits on. */
export interface GateFilesWait {
  readonly title: string;
  readonly paths: readonly string[];
  readonly on: { readonly taskId: TaskId; readonly workstreamId: WorkstreamId };
}

/** The fix task a gate that failed on files no run owns waits for. */
export interface GateFixWait {
  readonly title: string;
  readonly paths: readonly string[];
  readonly taskId: TaskId;
}

/** A gate whose machinery crashed, run again on a timer. */
export interface GateCrashWait {
  readonly label: string;
  readonly everyMinutes: number;
}

/** The most files a wait line names before it counts the rest. */
const GATE_FILES_SHOWN = 2;

/** A wait as the scheduler finds it on a tick; `since` is kept by the store. */
export type FoundWait = Omit<QueueWait, 'since'>;

/**
 * What each queued run waits for, as the scheduler's last tick found it. Held in memory: a restart
 * forgets it, and the first tick after finds it again. A wait keeps its `since` while its kind, what it
 * waits on, the claim it names and whether it can end stay the same.
 */
export interface QueueWaits {
  record(id: WorkstreamId, wait: FoundWait): void;
  get(id: WorkstreamId): QueueWait | undefined;
  /** Forgets every run but these: the ones still queued and not launched. */
  retain(ids: Iterable<WorkstreamId>): void;
  /**
   * A verifying run's gate waits for `ahead` other gates to finish with the gate slots. Kept apart from
   * the queued runs' waits, so `retain` never forgets it; `endGate` does, once the wait is over.
   */
  gateSlot(id: WorkstreamId, ahead: number): void;
  /** A verifying run's gate waits for its batch's gate turn, kept as `gateSlot`'s wait is. */
  gateTurn(id: WorkstreamId): void;
  /**
   * A verifying run's gate failed on files another task left uncommitted in the shared folder, and waits
   * for that task to commit or revert them, kept as `gateSlot`'s wait is.
   */
  gateFiles(id: WorkstreamId, input: GateFilesWait): void;
  /** The run's gate failed on files no run owns: it waits for the project's fix task for them. */
  gateFix(id: WorkstreamId, input: GateFixWait): void;
  /** The run's gate crashed, and runs again on a timer while another run hit the same crash. */
  gateCrash(id: WorkstreamId, input: GateCrashWait): void;
  /**
   * A verifying run's gate waits for files in the shared folder that are uncommitted in its claims
   * and that none of its edits named, kept as `gateSlot`'s wait is.
   */
  gateUncommitted(id: WorkstreamId, paths: readonly string[]): void;
  /** The run's gate wait is over: its gate holds its turn and slot, or stopped waiting. */
  endGate(id: WorkstreamId): void;
  /**
   * A run that is under way (its next session or its gate) waits for a hold on new work: the overloaded
   * Mac or a waiting update. Kept as `gateSlot`'s wait is, and its `since` stays while the run goes
   * from one hold to the other.
   */
  held(id: WorkstreamId, hold: HoldReason): void;
  /** The run is no longer held: the hold cleared, or the wait was stopped. */
  endHeld(id: WorkstreamId): void;
  /** The run's first session waits for its before picture, kept as `gateSlot`'s wait is. */
  pictureBefore(id: WorkstreamId): void;
  /** The run no longer waits for its before picture. */
  endPictureBefore(id: WorkstreamId): void;
  /** Emits one `workstream.wait_changed` per run whose wait said something new since the last flush. */
  flush(): void;
}

export function createQueueWaits(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
}): QueueWaits {
  const waits = new Map<WorkstreamId, QueueWait>();
  const changed = new Set<WorkstreamId>();
  const gates = new Map<WorkstreamId, QueueWait>();
  const gateChanged = new Set<WorkstreamId>();
  // The runs whose gate wait the last flush emitted: a wait that begins and ends between two flushes
  // emits nothing.
  const gateShown = new Set<WorkstreamId>();

  /** `found` as stored over `before`, and whether it says something new. */
  function next(
    before: QueueWait | undefined,
    found: FoundWait,
  ): { readonly wait: QueueWait; readonly changed: boolean } {
    const wait = { ...found, line: fit(found.line) };
    const same =
      before?.kind === wait.kind &&
      before.endless === wait.endless &&
      before.on?.taskId === wait.on?.taskId &&
      before.on?.workstreamId === wait.on?.workstreamId &&
      sameClaim(before.claim, wait.claim);
    const since = same ? before.since : deps.clock.now().toISOString();
    return { wait: { ...wait, since }, changed: !same || before.line !== wait.line };
  }

  function recordGate(id: WorkstreamId, found: FoundWait): void {
    const { wait, changed: isNew } = next(gates.get(id), found);
    if (isNew) gateChanged.add(id);
    gates.set(id, wait);
  }

  return {
    record(id, found) {
      const { wait, changed: isNew } = next(waits.get(id), found);
      if (isNew) changed.add(id);
      waits.set(id, wait);
    },
    get: (id) => waits.get(id) ?? gates.get(id),
    retain(ids) {
      const keep = new Set(ids);
      for (const id of waits.keys()) if (!keep.has(id)) waits.delete(id);
      for (const id of changed) if (!keep.has(id)) changed.delete(id);
    },
    gateSlot(id, ahead) {
      recordGate(id, queueWait.gateSlot(ahead));
    },
    gateTurn(id) {
      recordGate(id, queueWait.gateTurn());
    },
    gateFiles(id, input) {
      recordGate(id, queueWait.gateFiles(input));
    },
    gateFix(id, input) {
      recordGate(id, queueWait.gateFix(input));
    },
    gateCrash(id, input) {
      recordGate(id, queueWait.gateCrash(input));
    },
    gateUncommitted(id, paths) {
      recordGate(id, queueWait.gateUncommitted(paths));
    },
    endGate(id) {
      if (!gates.delete(id)) return;
      if (gateShown.has(id)) gateChanged.add(id);
      else gateChanged.delete(id);
    },
    held(id, hold) {
      const found =
        hold.kind === HoldKind.Update ? queueWait.heldByUpdate() : queueWait.heldByLoad();
      const before = gates.get(id);
      const heldBefore =
        before?.kind === QueueWaitKind.Machine || before?.kind === QueueWaitKind.Update;
      const { wait, changed: isNew } = next(before, found);
      // The lane has been held since it first waited, whichever hold it waits for now.
      gates.set(id, heldBefore ? { ...wait, since: before.since } : wait);
      if (isNew) gateChanged.add(id);
    },
    endHeld(id) {
      const before = gates.get(id);
      if (before?.kind !== QueueWaitKind.Machine && before?.kind !== QueueWaitKind.Update) return;
      gates.delete(id);
      if (gateShown.has(id)) gateChanged.add(id);
      else gateChanged.delete(id);
    },
    pictureBefore(id) {
      recordGate(id, queueWait.pictureBefore());
    },
    endPictureBefore(id) {
      if (gates.get(id)?.kind !== QueueWaitKind.Before) return;
      gates.delete(id);
      if (gateShown.has(id)) gateChanged.add(id);
      else gateChanged.delete(id);
    },
    flush() {
      if (changed.size === 0 && gateChanged.size === 0) return;
      const ids = new Set([...changed, ...gateChanged]);
      for (const id of gateChanged)
        if (gates.has(id)) gateShown.add(id);
        else gateShown.delete(id);
      changed.clear();
      gateChanged.clear();
      deps.state.write((ctx) => {
        for (const id of ids)
          ctx.emit({
            type: EventType.WorkstreamWaitChanged,
            entityType: 'workstream',
            entityId: id,
            data: { wait: waits.get(id) ?? gates.get(id) ?? null },
          });
      });
    },
  };
}

function sameClaim(a: QueueWaitClaim | undefined, b: QueueWaitClaim | undefined): boolean {
  const name = (claim: QueueWaitClaim | undefined) =>
    claim === undefined || claim.kind === ClaimKind.Folder ? undefined : claim.name;
  return a?.kind === b?.kind && name(a) === name(b);
}

function fit(line: string): string {
  return line.length <= QUEUE_WAIT_LINE_MAX ? line : `${line.slice(0, QUEUE_WAIT_LINE_MAX - 1)}…`;
}

/**
 * The batch states a run's batch never opens from, so a run waiting in it waits for ever. A failed
 * batch is not one: the builder's Retry on its card reopens it.
 */
const ENDED_BATCH: ReadonlySet<string> = new Set([
  BatchState.Abandoned,
  BatchState.Shipped,
  BatchState.Closed,
]);

/** The most copy holders a wait line names before it counts the rest. */
const COPY_HOLDERS_SHOWN = 3;

/** What a copy waiting its turn waits for, naming who holds the project's copies. */
function copyTurnWords(holders: readonly CopyHolder[]): string {
  const count = holders.length;
  if (count === 0) return 'for its turn to be cut as the next copy';
  const named = holders
    .slice(0, COPY_HOLDERS_SHOWN)
    .map((h) => (h.waitsForBuilder ? `${h.title}, which waits for you` : h.title));
  const more = count - named.length;
  if (more > 0) named.push(`${String(more)} more`);
  return `for one of ${String(count)} ${count === 1 ? 'copy' : 'copies'} to finish its work, then its turn as the next copy. Held by: ${named.join('; ')}`;
}

/** Names a failed run that holds a claim and the card its answer waits on. */
export function failedHolderWords(holderTitle: string, card: string | null): string {
  return card === null
    ? `${holderTitle}, which failed`
    : `${holderTitle}, which failed and waits for you on "${card}"`;
}

/** Why a queued run says its account holds it. */
export type AccountWaitWhy =
  | 'signing in'
  | 'reading its models'
  | 'not ready'
  | 'blocked'
  | 'unreachable'
  | 'unable to start sessions';

/** What a queued run says of the account it waits for. */
function accountLine(why: AccountWaitWhy): string {
  switch (why) {
    case 'blocked':
      return 'for its account, which is paused or over its limit';
    case 'unreachable':
      return "for its account, which 10db can't reach; it checks again every few minutes";
    case 'signing in':
    case 'reading its models':
    case 'not ready':
    case 'unable to start sessions':
      return `for its account, which is ${why}`;
  }
}

/** How a dependency's wait line says it ended. */
const endedWords: Readonly<Record<PrerequisiteEnd, string>> = {
  failed: 'failed',
  cancelled: 'was cancelled',
  unmerged:
    "finished but its work won't reach the base: its pull request closed without merging or its batch was abandoned",
};

/** What the ended prerequisite's Inbox card offers, as its wait line names it. */
const endedAnswers: Readonly<Record<PrerequisiteEnd, string>> = {
  failed: 'retry it, drop it or cancel what waits',
  cancelled: 'retry it, drop it or cancel what waits',
  unmerged: 'drop it or cancel what waits',
};

/** The plain words of each wait the scheduler records, with whether it can end by itself. */
export const queueWait = {
  lane: (): FoundWait => ({
    kind: QueueWaitKind.Lane,
    line: 'for a free lane',
    endless: false,
    on: null,
  }),
  /** The run's own project has `inUse` of its `limit` lanes busy, whatever room the Mac has. */
  projectLanes: (inUse: number, limit: number): FoundWait => ({
    ...queueWait.lane(),
    line: `for a free lane in this project: ${String(inUse)} of ${String(limit)} ${limit === 1 ? 'lane' : 'lanes'} in use`,
  }),
  machine: (): FoundWait => ({
    kind: QueueWaitKind.Machine,
    line: 'for the Mac to be less busy',
    endless: false,
    on: null,
  }),
  /**
   * Queued while a waiting update holds new work. `waitsOn` is what the update waits on, '' when
   * nothing runs; it comes last, so a long line loses names and never the way out.
   */
  update: (waitsOn: string): FoundWait => ({
    kind: QueueWaitKind.Update,
    line: `for an update to install. ${INSTALL_NOW_ENDS_WAIT}${waitsOn === '' ? '' : `. It waits for ${waitsOn}`}`,
    endless: false,
    on: null,
  }),
  account: (why: AccountWaitWhy): FoundWait => ({
    kind: QueueWaitKind.Account,
    line: accountLine(why),
    endless: false,
    on: null,
  }),
  folder: (holders: string): FoundWait => ({
    kind: QueueWaitKind.Folder,
    line: `for ${holders} to finish with Your folder`,
    endless: false,
    on: null,
  }),
  pass: (line: string): FoundWait => ({
    kind: QueueWaitKind.Pass,
    line,
    endless: false,
    on: null,
  }),
  checkout: (line: string): FoundWait => ({
    kind: QueueWaitKind.Checkout,
    line,
    endless: false,
    on: null,
  }),
  /**
   * The run's batch is not open with its copy made: still being cut, or over for good. `holders` are
   * the copies that take the project's Most Tasks at Once when the batch's copy waits its turn, which
   * no cut has begun for; none when it waits only for admission or the copies ahead of it in line.
   */
  copy: (batch: BatchDto | null, holders?: readonly CopyHolder[]): FoundWait => {
    const ended = batch !== null && ENDED_BATCH.has(batch.state);
    const failed = batch !== null && batch.state === BatchState.Failed;
    const turn = holders === undefined ? null : copyTurnWords(holders);
    return {
      kind: QueueWaitKind.Copy,
      line: failed
        ? 'for you to retry its failed batch on the Board'
        : ended
          ? `on a batch that is ${batch.state.toLowerCase()} and will not open again`
          : (turn ?? 'for its batch to open'),
      endless: ended,
      on: null,
    };
  },
  parked: (): FoundWait => ({
    kind: QueueWaitKind.Parked,
    line: 'for you to move it out of the column you parked it in',
    endless: false,
    on: null,
  }),
  keptWork: (): FoundWait => ({
    kind: QueueWaitKind.KeptWork,
    line: 'for the failed run’s work to come out of Your folder',
    endless: false,
    on: null,
  }),
  /**
   * The first dependency that can't finish, else the first that waits. One that waits for its copy to
   * land in the run's own batch waits for this run: the copy lands only once this run is done. One that
   * ended and has a card (`carded`) waits for the builder's answer there, which can end the wait.
   */
  dependency: (
    deps: readonly DependencyWait[],
    ownBatch: string | null,
    carded: (prerequisiteId: TaskId) => boolean,
  ): FoundWait | null => {
    const stuck = (d: DependencyWait): boolean =>
      d.ended !== null ||
      d.waitsForThis ||
      (d.landing && d.landingBatchId !== null && d.landingBatchId === ownBatch);
    const onCardOf = (d: DependencyWait): boolean => d.ended !== null && carded(d.taskId);
    // A stuck dependency with no card to answer comes first, so a carded one never hides it.
    const dep = deps.find((d) => stuck(d) && !onCardOf(d)) ?? deps.find(stuck) ?? deps[0];
    if (dep === undefined) return null;
    const onCard = onCardOf(dep);
    // A prerequisite held on its branch waits on the builder's answer to its one card: the wait
    // can end, so it is not endless and no card of its own is raised for it.
    if (dep.heldOn !== null && dep.heldTitle !== null)
      return {
        kind: QueueWaitKind.Dependency,
        line: `for ${dep.title}, which waits on your answer to "${dep.heldTitle}"`,
        endless: false,
        on: { taskId: dep.taskId, workstreamId: dep.heldRunId },
      };
    const line =
      dep.ended === null
        ? dep.landing
          ? dep.landingBatchId === ownBatch || dep.waitsForThis
            ? `for ${dep.title}'s copy to land, which waits for this task`
            : `for ${dep.title}'s copy to land`
          : dep.merge === 'ship'
            ? dep.waitsForThis
              ? `for ${dep.title}'s batch to ship, which waits for this task`
              : `for ${dep.title}'s batch to ship`
            : dep.merge === 'merge'
              ? `for ${dep.title} to merge`
              : `for ${dep.title} to finish`
        : `for ${dep.title}, which ${endedWords[dep.ended]}${
            onCard ? `: its card in the Inbox can ${endedAnswers[dep.ended]}` : ''
          }`;
    return {
      kind: QueueWaitKind.Dependency,
      line,
      endless: stuck(dep) && !onCard,
      on: { taskId: dep.taskId, workstreamId: dep.failedRunId },
    };
  },
  /**
   * A claim another run holds. A failed holder whose card is open waits for the builder's answer there,
   * which can end; a finished holder, or a failed one with no card, never frees it by itself.
   */
  claim: (input: {
    readonly kind: ClaimKind;
    /** The claim's name; the folder's is never shown. */
    readonly name: string;
    readonly holderTitle: string;
    readonly holder: { readonly taskId: TaskId; readonly workstreamId: WorkstreamId };
    readonly holderState: WorkstreamState;
    /** The title of the failed holder's open card, if it has one. */
    readonly card: string | null;
    /** Why the holder's park is held, when its work can't leave Your folder yet. */
    readonly parkHeld?: string | null;
    /** The finished holder is still to be parked: its claims go once its work is out of Your folder. */
    readonly parkOwed?: boolean;
  }): FoundWait => {
    const folder = input.kind === ClaimKind.Folder;
    const on = {
      kind: QueueWaitKind.Claim,
      on: input.holder,
      claim:
        input.kind === ClaimKind.Folder
          ? { kind: input.kind }
          : { kind: input.kind, name: input.name },
    };
    if (input.parkHeld !== undefined && input.parkHeld !== null)
      return {
        ...on,
        line: `for ${input.holderTitle}, whose work can't leave Your folder: ${input.parkHeld}`,
        endless: false,
      };
    const onCard = input.holderState === WorkstreamState.Failed && input.card !== null;
    const name = folder ? 'Your Folder' : input.name;
    if (input.parkOwed === true && !onCard)
      return {
        ...on,
        line: `for ${name}, still held by ${input.holderTitle}, whose work 10db is moving out of Your Folder`,
        endless: false,
      };
    const ended = isTerminal(input.holderState) && !onCard;
    return {
      ...on,
      line: onCard
        ? `for ${name}, still held by ${failedHolderWords(input.holderTitle, input.card)}`
        : ended
          ? `for ${name}, still held by ${input.holderTitle}, which has finished`
          : folder
            ? `for ${input.holderTitle} in Your Folder`
            : `for ${input.holderTitle} to finish with ${input.name}`,
      endless: ended,
    };
  },
  /** 10db reached its daily limit in the project; this run it started itself starts tomorrow or on Carry On Today. */
  ceiling: (): FoundWait => ({
    kind: QueueWaitKind.Ceiling,
    line: 'for tomorrow: 10db reached its daily limit in this project',
    endless: false,
    on: null,
  }),
  /** Its first session waits while 10db takes the before picture of the page it will change. */
  pictureBefore: (): FoundWait => ({
    kind: QueueWaitKind.Before,
    line: 'for its before picture to be taken before its first session starts',
    endless: false,
    on: null,
  }),
  /** Under way, its next session or its gate is held while the Mac is overloaded. */
  heldByLoad: (): FoundWait => ({
    kind: QueueWaitKind.Machine,
    line: 'for the overloaded Mac to ease before its next session or gate starts',
    endless: false,
    on: null,
  }),
  /** Under way, its next session or its gate is held until the update that waits has installed. */
  heldByUpdate: (): FoundWait => ({
    kind: QueueWaitKind.Update,
    line: `for the update that waits to install before its next session or gate starts. ${INSTALL_NOW_ENDS_WAIT}`,
    endless: false,
    on: null,
  }),
  /** Verifying, its gate waits for `ahead` other gates to finish with the Mac's gate slots. */
  gateSlot: (ahead: number): FoundWait => ({
    kind: QueueWaitKind.Gate,
    line:
      ahead <= 1
        ? 'for another gate to finish before its own runs'
        : `for ${String(ahead)} other gates to finish before its own runs`,
    endless: false,
    on: null,
  }),
  /** Verifying, its gate waits for another gate of its batch: a batch's gates share one checkout. */
  gateTurn: (): FoundWait => ({
    kind: QueueWaitKind.Gate,
    line: "for its batch's other gate to finish before its own runs",
    endless: false,
    on: null,
  }),
  /** Verifying, its gate failed only on files another task left uncommitted in the shared folder. */
  gateFiles: (input: GateFilesWait): FoundWait => {
    const shown = input.paths.slice(0, GATE_FILES_SHOWN).join(', ');
    const more = input.paths.length - GATE_FILES_SHOWN;
    return {
      kind: QueueWaitKind.Gate,
      line: `for "${input.title}" to commit or revert ${shown}${more > 0 ? ` and ${String(more)} more` : ''} before this gate runs again`,
      endless: false,
      on: input.on,
    };
  },
  /** Verifying, its gate failed on files no run owns; a fix task for the project works on them. */
  gateFix: (input: GateFixWait): FoundWait => {
    const shown = input.paths.slice(0, GATE_FILES_SHOWN).join(', ');
    const more = input.paths.length - GATE_FILES_SHOWN;
    return {
      kind: QueueWaitKind.Gate,
      line: `for the fix task "${input.title}" to land ${shown}${more > 0 ? ` and ${String(more)} more` : ''} before this gate runs again`,
      endless: false,
      on: { taskId: input.taskId, workstreamId: null },
    };
  },
  /** Verifying, its gate's machinery crashed and runs again by itself. */
  gateCrash: (input: GateCrashWait): FoundWait => ({
    kind: QueueWaitKind.Gate,
    line: `for its gate to run again (${input.label}, every ${String(input.everyMinutes)} minutes)`,
    endless: false,
    on: null,
  }),
  /** Verifying, with uncommitted files in its claims, in the shared folder, that it may not have written. */
  gateUncommitted: (paths: readonly string[]): FoundWait => {
    const shown = paths.slice(0, GATE_FILES_SHOWN).join(', ');
    const more = paths.length - GATE_FILES_SHOWN;
    return {
      kind: QueueWaitKind.Gate,
      line: `for ${shown}${more > 0 ? ` and ${String(more)} more` : ''} to be committed or reverted in Your Folder before its gate runs`,
      endless: false,
      on: null,
    };
  },
  /** Queued behind the task it deadlocked with twice, until that task ends or frees what they fought over. */
  turn: (input: {
    readonly title: string;
    readonly on: { readonly taskId: TaskId; readonly workstreamId: WorkstreamId };
  }): FoundWait => ({
    kind: QueueWaitKind.Turn,
    line: `Waits its turn behind "${input.title}", which it deadlocked with twice`,
    endless: false,
    on: input.on,
  }),
} as const;
