import {
  AppStartChoice,
  type AppBudgetAsk,
  type AppCost,
  type AppTarget,
  HoldFor,
  type RunningApp,
} from '@10db/contracts';

// The rule that decides whether one more copy app starts: the memory budget, the Mac's pressure and the container
// engine's room. Pure, so its table is read as one: what it needs and has comes in, what to do comes out.

const GB = 1_000_000_000;
/** Each other lane or gate that runs keeps this much of the budget for itself. */
const LANE_RESERVE_BYTES = GB;
/** A start with no measured run before it: an app served alone, and one with a compose stack. */
const SERVED_BYTES = GB;
const COMPOSED_BYTES = 2.5 * GB;
const COMPOSED_CONTAINER_BYTES = 1.5 * GB;

const PRESSURE_WARNING = 2;
/** macOS's `kern.memorystatus_vm_pressure_level` when the Mac is critically short of memory. */
export const PRESSURE_CRITICAL = 4;

/** Half the Mac's memory, less what each lane or gate besides the one asking keeps. */
export function copyBudgetBytes(i: { totalBytes: number; otherBusyLanes: number }): number {
  return Math.max(0, Math.floor(i.totalBytes / 2) - i.otherBusyLanes * LANE_RESERVE_BYTES);
}

/**
 * What starting the app is expected to use: its measured peak when a run was measured (the warm one for a start
 * from stopped containers), else a default. `containerBytes` is the part the container engine holds.
 */
export function expectedBytes(
  cost: AppCost | null,
  warm: boolean,
  composed: boolean,
): { readonly bytes: number; readonly containerBytes: number; readonly measured: boolean } {
  const processBytes = warm ? (cost?.warmBytes ?? cost?.coldBytes) : cost?.coldBytes;
  const containers = warm
    ? (cost?.warmContainerBytes ?? cost?.coldContainerBytes)
    : cost?.coldContainerBytes;
  if (processBytes != null || containers != null) {
    const containerBytes = containers ?? 0;
    return { bytes: (processBytes ?? 0) + containerBytes, containerBytes, measured: true };
  }
  return composed
    ? { bytes: COMPOSED_BYTES, containerBytes: COMPOSED_CONTAINER_BYTES, measured: false }
    : { bytes: SERVED_BYTES, containerBytes: 0, measured: false };
}

export const AdmissionKind = {
  Start: 'start',
  StopThenStart: 'stop_then_start',
  Ask: 'ask',
  Skip: 'skip',
} as const;
export type AdmissionKind = (typeof AdmissionKind)[keyof typeof AdmissionKind];

export interface Admission {
  readonly kind: AdmissionKind;
  readonly stops: readonly AppTarget[];
  readonly ask: AppBudgetAsk | null;
  /** What to tell the builder; a start under a warning says so, and a skip says why. */
  readonly sentence: string | null;
}

/** A running app, with what stopping it frees of the container engine's memory. */
export type StoppableApp = RunningApp & { readonly engineBytes: number };

export interface AdmitInput {
  readonly needBytes: number;
  readonly needContainerBytes: number;
  readonly inUseBytes: number;
  readonly budgetBytes: number;
  /** macOS memory pressure: 1 normal, 2 warning, 4 critical; null when unread. */
  readonly pressure: number | null;
  readonly engineFreeBytes: number | null;
  readonly engineTotalBytes: number | null;
  readonly floorBytes: number;
  readonly running: readonly StoppableApp[];
  readonly holdFor: HoldFor;
}

/** What a start that was given up for want of room says first; a start that waits for it leaves it off. */
export const NOT_STARTED = 'Not started: ';

const gigabytes = (bytes: number): string => (bytes / GB).toFixed(1);

const minutes = (ms: number): number => Math.max(1, Math.round(ms / 60_000));

/**
 * Whether a start fits. It does when the apps in use plus its need are within the budget, the Mac's pressure is
 * not critical (a warning is only said), and the container engine keeps its floor free. A builder who does not fit
 * is asked; work stops idle apps, least recently seen first, when that is enough, and else is skipped.
 */
export function admitStart(i: AdmitInput): Admission {
  const critical = i.pressure === PRESSURE_CRITICAL;
  const warned = i.pressure === PRESSURE_WARNING;
  // An engine whose whole memory is at or under the floor cannot be eased by waiting: it is ignored.
  const { engineFreeBytes: free, engineTotalBytes: total } = i;
  const engineShort =
    i.floorBytes > 0 && free !== null && total !== null && total > i.floorBytes
      ? Math.max(0, i.floorBytes + i.needContainerBytes - free)
      : 0;
  const budgetShort = Math.max(0, i.inUseBytes + i.needBytes - i.budgetBytes);
  const warning = warned ? ' The Mac is also short of memory.' : '';
  if (budgetShort === 0 && engineShort === 0 && !critical)
    return {
      kind: AdmissionKind.Start,
      stops: [],
      ask: null,
      sentence: warned ? 'The Mac is short of memory.' : null,
    };

  const stoppable = i.running
    .filter((app) => app.refusesStop === null)
    .sort((a, b) => b.idleMs - a.idleMs);
  const using = i.running.length;
  const why = critical
    ? 'The Mac is critically short of memory.'
    : engineShort > 0 && budgetShort === 0
      ? `Docker has ${gigabytes(free ?? 0)} GB of its ${gigabytes(total ?? 0)} GB free. Starting this takes about ${gigabytes(i.needContainerBytes)} GB, and 10db keeps ${gigabytes(i.floorBytes)} GB free so Docker doesn't run out and stop your own apps.`
      : `Starting this needs about ${gigabytes(i.needBytes)} GB; ${gigabytes(i.inUseBytes)} GB are in use by ${String(using)} ${using === 1 ? 'copy' : 'copies'}.`;

  if (i.holdFor === HoldFor.Work) {
    const stops: AppTarget[] = [];
    // Each shortage is eased only by what frees it: an app that holds none of the engine's memory frees none.
    let overBudget = budgetShort;
    let underFloor = engineShort;
    for (const app of critical ? [] : stoppable) {
      const eases =
        (overBudget > 0 && (app.bytes ?? 0) > 0) || (underFloor > 0 && app.engineBytes > 0);
      if (!eases) continue;
      stops.push(app.target);
      overBudget -= app.bytes ?? 0;
      underFloor -= app.engineBytes;
    }
    if (overBudget <= 0 && underFloor <= 0 && stops.length > 0)
      return { kind: AdmissionKind.StopThenStart, stops, ask: null, sentence: why };
    return {
      kind: AdmissionKind.Skip,
      stops: [],
      ask: null,
      sentence: `${NOT_STARTED}${why}${warning}`,
    };
  }

  const idlest = stoppable[0];
  const options: AppBudgetAsk['options'] = [];
  if (idlest !== undefined)
    options.push({
      choice: AppStartChoice.StopIdlest,
      stops: idlest.target,
      label: `Stop the idlest (${idlest.label}, idle ${String(minutes(idlest.idleMs))} min)`,
    });
  for (const app of stoppable.slice(1, 3))
    options.push({
      choice: AppStartChoice.StopApp,
      stops: app.target,
      label: `Stop ${app.label}`,
    });
  options.push({ choice: AppStartChoice.Wait, stops: null, label: 'Wait until memory frees up' });
  if (!critical)
    options.push({ choice: AppStartChoice.StartAnyway, stops: null, label: 'Start anyway' });
  options.push({ choice: AppStartChoice.Cancel, stops: null, label: 'Cancel' });
  const sentence = `${why}${idlest === undefined ? '' : ` Stop the idlest (${idlest.label}, idle ${String(minutes(idlest.idleMs))} min)?`}${warning}`;
  return {
    kind: AdmissionKind.Ask,
    stops: [],
    ask: {
      needBytes: i.needBytes,
      inUseBytes: i.inUseBytes,
      budgetBytes: i.budgetBytes,
      sentence,
      options,
    },
    sentence,
  };
}
