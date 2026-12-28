import {
  createLaneProcessWatch,
  createProcessLedger,
  LaneProcessFailure,
  LedgerKind,
  removeProcessLedger,
  type LaneProcessSetup,
  type LaneProcessWatch,
  type LedgerSweep,
} from '../sandbox';

/** Where a preview's processes are remembered, as the pictures browser's are. */
export interface PreviewLedgers {
  /** The files root the lane ledgers live in, which no lane command reads or writes. */
  readonly root: string;
  readonly sweep: LedgerSweep;
  readonly processes: LaneProcessSetup;
}

/**
 * Remembers a running preview's processes in a ledger: the sweep spares it while the preview runs,
 * and a daemon that dies leaves it for the next start to reap.
 */
export interface PreviewLedger {
  /** The ledger file's path, which names what the preview left running. */
  readonly file: string;
  /** Watches the preview's process group from its leader. */
  track(pid: number): Promise<void>;
  /** Reads the preview's processes now: what its command has just left running is in the ledger after. */
  look(): Promise<void>;
  /** Remembers what the caller proves is the preview's though it left the command's tree and group. */
  readonly adopt: LaneProcessWatch['adopt'];
  /** Stops whatever of the preview still runs and lets the ledger go. */
  end(): Promise<void>;
  /** True while it remembers processes it could not stop. */
  pending(): boolean;
}

/** Creates the ledger and holds it in the sweep at once, before the preview starts. */
export function openPreviewLedger(
  deps: PreviewLedgers,
  onError: (failure: LaneProcessFailure, error: unknown) => void,
): PreviewLedger {
  const file = createProcessLedger(
    deps.root,
    deps.processes.ownPid ?? process.pid,
    LedgerKind.Preview,
  );
  deps.sweep.hold(file);
  const watch = createLaneProcessWatch({
    ...deps.processes,
    ledger: file,
    ledgerKind: LedgerKind.Preview,
    onError,
    // A started app's command returns and leaves the app in its group.
    keepRootGroup: true,
  });
  let ended = false;
  return {
    file,
    async track(pid) {
      // With no start time the watch reads the process itself.
      await watch.track({ pid, startedAt: null });
    },
    look: () => watch.look(),
    adopt: (prove) => watch.adopt(prove),
    pending: () => watch.pending(),
    async end() {
      if (ended) return;
      ended = true;
      try {
        await watch.end();
      } catch (error) {
        onError(LaneProcessFailure.Table, error);
      }
      // What could not be stopped stays named: the sweep tries again, and the next start if it never can.
      const kept = watch.pending();
      deps.sweep.release(file);
      if (kept) deps.sweep.later();
      else removeProcessLedger(file, deps.root);
    },
  };
}
