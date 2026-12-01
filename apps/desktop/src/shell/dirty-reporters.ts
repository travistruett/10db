/**
 * The views that hold unsaved edits, each under its own token. One view's save clearing its own report
 * never clears another's, so a field whose save was refused keeps the guard while its neighbour saves.
 */
export class DirtyReporters {
  private readonly reporters = new Map<object, string>();

  private snapshot: readonly string[] = [];
  private readonly listeners = new Set<() => void>();

  /** Records that the view under `token` holds (or no longer holds) unsaved edits, named `label`. */
  set(token: object, dirty: boolean, label = ''): void {
    if (dirty) this.reporters.set(token, label);
    else this.reporters.delete(token);
    this.refresh();
  }

  /** Calls `listener` whenever the set of unsaved names changes; returns what ends it. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The names as they stand, the same array until they change, for a view that draws them. */
  current = (): readonly string[] => this.snapshot;

  private refresh(): void {
    const next = this.labels();
    if (next.length === this.snapshot.length && next.every((l, i) => l === this.snapshot[i]))
      return;
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  /** Says whether any view holds unsaved edits. */
  any(): boolean {
    return this.reporters.size > 0;
  }

  /** The names of the dirty views that gave one, in the order they became dirty. */
  labels(): readonly string[] {
    return [...this.reporters.values()].filter((label) => label !== '');
  }

  clear(): void {
    this.reporters.clear();
    this.refresh();
  }
}
