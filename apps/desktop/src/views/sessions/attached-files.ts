import type { ShapeFileDto } from '@10db/contracts';
import { useSyncExternalStore } from 'react';

// Files a builder dropped, picked or pasted that no message has carried yet: kept for the window, so a tab switch
// finds them beside the composer, and an upload that finishes after one still lands. A fresh tab holds the files
// themselves until its session exists; a chat holds what the daemon stored, which its next message sends.

class WaitingFiles<T> {
  private readonly lists = new Map<string, readonly T[]>();
  private readonly listeners = new Set<() => void>();
  private readonly none: readonly T[] = [];

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The files waiting under `key`, the same array until they change. */
  readonly get = (key: string): readonly T[] => this.lists.get(key) ?? this.none;

  readonly change = (key: string, to: (now: readonly T[]) => readonly T[]): void => {
    const next = to(this.get(key));
    if (next.length === 0) this.lists.delete(key);
    else this.lists.set(key, next);
    for (const listener of this.listeners) listener();
  };

  /**
   * Sends the files waiting under `key`. They stop waiting as the send starts, so a message sent before this one
   * is answered does not carry them again; a send that fails has them waiting again, ahead of any added since.
   */
  readonly sendWith = async (
    key: string,
    deliver: (files: readonly T[]) => Promise<unknown>,
  ): Promise<void> => {
    const files = this.get(key);
    this.change(key, (now) => now.filter((file) => !files.includes(file)));
    try {
      await deliver(files);
    } catch (error) {
      this.change(key, (now) => [...files, ...now]);
      throw error;
    }
  };
}

/** A chat's stored files, by chat id. */
export const attachedFiles = new WaitingFiles<ShapeFileDto>();

/** A fresh tab's files, not yet uploaded, by tab id. */
export const heldFiles = new WaitingFiles<File>();

export function useWaitingFiles<T>(store: WaitingFiles<T>, key: string): readonly T[] {
  return useSyncExternalStore(store.subscribe, () => store.get(key));
}
