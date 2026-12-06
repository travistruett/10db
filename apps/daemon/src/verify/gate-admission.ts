import { passingGateDurations, type DbReader } from '@10db/db';
import type { ProjectId } from '@10db/contracts';

/** What a gate is expected to cost the machine, for deciding whether it may run beside another. */
export interface GateCost {
  /** The project the gate belongs to; two gates of one project never run together. */
  readonly projectId: ProjectId;
  /**
   * Typical wall seconds of a passing run of the same command in the project, the units the history is
   * recorded in. Null with no passing run recorded.
   */
  readonly wallSeconds: number | null;
}

/** What the machine can take now. */
export interface MachineLoad {
  readonly cores: number;
  /** The one-minute load average. */
  readonly load: number;
}

/** At or over this many wall seconds a gate is heavy and runs alone. */
export const HEAVY_GATE_SECONDS = 180;

/**
 * A second gate starts only below this load per core. The load guard declares an overload at twice the
 * cores, so a second gate is never started into the territory where the guard would hold new work.
 */
export const ADMIT_LOAD_PER_CORE = 1;

/** How many of a command's latest passing runs say how long it typically takes. */
const HISTORY_RUNS = 10;

/**
 * Whether `candidate` may start beside the gates in `running`. The first gate always runs. A later one
 * runs only when it belongs to a different project than every running gate (gates of one project share
 * its checkout, its ports and its dev stack), it and every running gate have a measured wall time under
 * `HEAVY_GATE_SECONDS` (a gate with no measure counts as heavy), and the load is under
 * `ADMIT_LOAD_PER_CORE` per core. The cores are shared by the budget each gate is given as it starts.
 */
export function admitGate(
  candidate: GateCost | null,
  running: readonly (GateCost | null)[],
  machine: MachineLoad,
): boolean {
  if (running.length === 0) return true;
  if (candidate === null || machine.load >= ADMIT_LOAD_PER_CORE * machine.cores) return false;
  for (const other of [candidate, ...running]) {
    if (other?.wallSeconds == null || other.wallSeconds >= HEAVY_GATE_SECONDS) return false;
  }
  return running.every((other) => other?.projectId !== candidate.projectId);
}

/** The median of the command's latest passing runs in seconds; null with none recorded. */
export function gateCostOf(db: DbReader, projectId: ProjectId, command: string): GateCost {
  const sorted = passingGateDurations(db, projectId, command, HISTORY_RUNS).toSorted(
    (a, b) => a - b,
  );
  const middle = Math.floor(sorted.length / 2);
  const medianMs =
    sorted.length === 0
      ? null
      : sorted.length % 2 === 1
        ? (sorted[middle] ?? 0)
        : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return { projectId, wallSeconds: medianMs === null ? null : medianMs / 1000 };
}
