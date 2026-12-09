import type { CopyId, PickArrived, ProjectId } from '@10db/contracts';
import { useSyncExternalStore } from 'react';

// Open the App's Preview belongs to no task: what it shows, and the first note made in it, wait here until a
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
let held: HeldNote | null = null;
const listeners = new Set<() => void>();

const changed = (): void => {
  for (const listener of listeners) listener();
};

export const scratchApps = {
  set: (projectId: ProjectId, app: ScratchApp): void => {
    apps.set(projectId, app);
  },
  get: (projectId: ProjectId): ScratchApp | undefined => apps.get(projectId),
  hold: (note: HeldNote | null): void => {
    held = note;
    changed();
  },
  held: (): HeldNote | null => held,
} as const;

/** The note being held for a page, re-read as it changes. */
export function useHeldNote(): HeldNote | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => held,
  );
}
