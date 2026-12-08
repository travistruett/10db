import { AppCost, type ProjectId } from '@10db/contracts';
import {
  getAppSetting,
  setAppSetting,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import type { ProcessRow, ProcessSnapshot } from '../load';

// What a copy's app costs in memory: sampled while it runs, and its peak over the first two minutes kept per
// project, cold (first start) and warm (from stopped containers), the app's own processes and its containers apart.

/** How often the running apps are measured. */
export const SAMPLE_EVERY_MS = 30_000;
/** How long after a start its peak is taken as the app's cost. */
export const PEAK_WINDOW_MS = 120_000;

export interface Sample {
  readonly processBytes: number;
  readonly containerBytes: number;
}

export interface MeterSources {
  readonly processes: ProcessSnapshot;
  /** What the containers of the copy at `folder` use together. */
  containerBytes(folder: string): Promise<number>;
}

/** What to measure of one app: the process groups it started and the folder its containers belong to. */
export interface Measured {
  readonly groups: readonly number[];
  readonly folder: string;
}

/** Whether `row`, or an ancestor of it, leads one of the groups. */
function inGroups(
  row: ProcessRow,
  byPid: ReadonlyMap<number, ProcessRow>,
  groups: ReadonlySet<number>,
): boolean {
  const seen = new Set<number>();
  for (let at: ProcessRow | undefined = row; at && !seen.has(at.pid); at = byPid.get(at.ppid)) {
    if (groups.has(at.pgid) || groups.has(at.pid)) return true;
    seen.add(at.pid);
  }
  return false;
}

/** The resident memory of each app's processes and the use of its containers, from one read of the machine. */
export async function measureApps<K>(
  sources: MeterSources,
  apps: ReadonlyMap<K, Measured>,
): Promise<Map<K, Sample>> {
  const measured = new Map<K, Sample>();
  if (apps.size === 0) return measured;
  const rows = await sources.processes.rows();
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  for (const [key, app] of apps) {
    const groups = new Set(app.groups);
    const processBytes = rows
      .filter((row) => inGroups(row, byPid, groups))
      .reduce((sum, row) => sum + row.rssBytes, 0);
    const containerBytes = await sources.containerBytes(app.folder).catch(() => 0);
    measured.set(key, { processBytes, containerBytes });
  }
  return measured;
}

/** The highest use seen since a start, kept while the start's window is open. */
export interface PeakWindow {
  readonly startedAt: number;
  readonly warm: boolean;
  /** How long the start took to answer. */
  readonly startMs: number | null;
  readonly processBytes: number;
  readonly containerBytes: number;
}

export function openWindow(startedAt: number, warm: boolean, startMs: number | null): PeakWindow {
  return { startedAt, warm, startMs, processBytes: 0, containerBytes: 0 };
}

/** The window with the sample taken into it, and whether it has run its two minutes. */
export function observePeak(
  window: PeakWindow,
  sample: Sample,
  now: number,
): { readonly window: PeakWindow; readonly over: boolean } {
  return {
    window: {
      ...window,
      processBytes: Math.max(window.processBytes, sample.processBytes),
      containerBytes: Math.max(window.containerBytes, sample.containerBytes),
    },
    over: now - window.startedAt >= PEAK_WINDOW_MS,
  };
}

/** The project's cost with a finished window written into its cold or warm half. */
export function withPeak(cost: AppCost | null, window: PeakWindow): AppCost {
  const empty: AppCost = {
    coldBytes: null,
    warmBytes: null,
    coldContainerBytes: null,
    warmContainerBytes: null,
    coldMs: null,
    warmMs: null,
  };
  const was = cost ?? empty;
  return window.warm
    ? {
        ...was,
        warmBytes: window.processBytes,
        warmContainerBytes: window.containerBytes,
        warmMs: window.startMs,
      }
    : {
        ...was,
        coldBytes: window.processBytes,
        coldContainerBytes: window.containerBytes,
        coldMs: window.startMs,
      };
}

const costKey = (projectId: ProjectId): string => `app-cost:${projectId}`;

/** What the project's copy app was last measured to cost; null before one was. */
export function readAppCost(db: DbReader, projectId: ProjectId): AppCost | null {
  const parsed = AppCost.safeParse(getAppSetting(db, costKey(projectId)));
  return parsed.success ? parsed.data : null;
}

export function writeAppCost(write: WriteContext, projectId: ProjectId, cost: AppCost): void {
  // A zod object of plain numbers and nulls is JSON.
  const json: Json = { ...cost };
  setAppSetting(write, costKey(projectId), json);
}
