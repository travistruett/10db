import type { CopyId, PickArrived, ProjectId, TaskId } from '@10db/contracts';
import { useSyncExternalStore } from 'react';

// Preview the App's Preview belongs to no task: what it shows, and the first note made in it, wait here until a
// page is known for the note.

export interface ScratchApp {
  readonly appUrl: string;
  readonly copyId: CopyId;
  readonly repoPath: string;
}

/** A note made with no task whose route matched no page: held until the builder says which page it is for. */
export interface HeldNote {
  readonly projectId: ProjectId;
  readonly arrived: PickArrived;
}

const apps = new Map<ProjectId, ScratchApp>();
let held: readonly HeldNote[] = [];
const placed = new Map<string, TaskId>();
const removed = new Set<string>();
const listeners = new Set<() => void>();

const changed = (): void => {
  for (const listener of listeners) listener();
};

const release = (pickId: string): void => {
  held = held.filter((note) => note.arrived.pick.id !== pickId);
  changed();
};

export const scratchApps = {
  set: (projectId: ProjectId, app: ScratchApp): void => {
    apps.set(projectId, app);
  },
  get: (projectId: ProjectId): ScratchApp | undefined => apps.get(projectId),
  hold: (note: HeldNote): void => {
    held = [...held, note];
    changed();
  },
  /** Lets go of a held note, whether it was placed or dropped. */
  release,
  /** A pick taken back in the Preview: a held note goes, and one still being placed gets no chip. */
  remove: (pickId: string): void => {
    removed.add(pickId);
    release(pickId);
  },
  wasRemoved: (pickId: string): boolean => removed.has(pickId),
  /** The Preview sent the pick, perhaps again after an edit: it counts. */
  arrived: (pickId: string): void => {
    removed.delete(pickId);
  },
  /** Remembers which task took a note, so removing its pick in the Preview finds the chip. */
  placed: (pickId: string, taskId: TaskId): void => {
    placed.set(pickId, taskId);
  },
  taskOf: (pickId: string): TaskId | undefined => placed.get(pickId),
} as const;

/** The notes being held for a page, oldest first, re-read as they change. */
export function useHeldNotes(): readonly HeldNote[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => held,
  );
}
