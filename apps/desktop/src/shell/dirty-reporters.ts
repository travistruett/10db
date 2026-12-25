/**
 * The views that hold unsaved edits, each under its own token. One view's save clearing its own report
 * never clears another's, so a field whose save was refused keeps the guard while its neighbour saves.
 */
export class DirtyReporters {
  private readonly reporters = new Set<object>();

  /** Records that the view under `token` holds (or no longer holds) unsaved edits. */
  set(token: object, dirty: boolean): void {
    if (dirty) this.reporters.add(token);
    else this.reporters.delete(token);
  }

  /** Says whether any view holds unsaved edits. */
  any(): boolean {
    return this.reporters.size > 0;
  }

  clear(): void {
    this.reporters.clear();
  }
}
