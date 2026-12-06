import { passingGateDurations, type DbReader } from '@10db/db';
import type { ProjectId } from '@10db/contracts';

/** What a gate is expected to cost the machine, for deciding whether it may run beside another. */
export interface GateCost {
  /** The cores its test and build workers are held to (`coreShare`). */
  readonly cores: number;
  /**
   * Typical wall seconds of a passing run of the same command in the project times `cores`: the closest
   * measure 10db records, since a gate's own CPU time is not. Null with no passing run recorded.
   */
  readonly coreSeconds: number | null;
}

/** What the machine can take now. */
export interface MachineLoad {
  readonly cores: number;
  /** The one-minute load average. */
  readonly load: number;
}

/** At or over this many core-seconds a gate is heavy and runs alone. */
export const HEAVY_GATE_CORE_SECONDS = 600;

/**
 * A second gate starts only below this load per core. The load guard declares an overload at twice the
 * cores, so a second gate is never started into the territory where the guard would hold new work.
 */
export const ADMIT_LOAD_PER_CORE = 1;

/** How many of a command's latest passing runs say how long it typically takes. */
const HISTORY_RUNS = 10;

/**
 * Whether `candidate` may start beside the gates in `running`. The first gate always runs. A later one
 * runs only when it and every running gate has a measured cost under `HEAVY_GATE_CORE_SECONDS` (a gate
 * with no measure counts as heavy), their cores together fit the machine, and the load is under
 * `ADMIT_LOAD_PER_CORE` per core.
 */
export function admitGate(
  candidate: GateCost | null,
  running: readonly (GateCost | null)[],
  machine: MachineLoad,
): boolean {
  if (running.length === 0) return true;
  if (candidate === null || machine.load >= ADMIT_LOAD_PER_CORE * machine.cores) return false;
  let cores = candidate.cores;
  for (const other of [candidate, ...running]) {
    if (other?.coreSeconds == null || other.coreSeconds >= HEAVY_GATE_CORE_SECONDS) return false;
  }
  for (const other of running) cores += other?.cores ?? 0;
  return cores <= machine.cores;
}

/** The median of the command's latest passing runs in seconds, times `cores`; null with none recorded. */
export function gateCostOf(
  db: DbReader,
  projectId: ProjectId,
  command: string,
  cores: number,
): GateCost {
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
  return { cores, coreSeconds: medianMs === null ? null : (medianMs / 1000) * cores };
}
