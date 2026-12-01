// Sending files one after another through a surface's adapter. One file at a time keeps the order they
// were dropped in and leaves the daemon one copy to hash, so a large file never starves the rest.

/** Where a file stands on its way to the surface that takes it. */
export const AttachPhase = {
  Queued: 'queued',
  Sending: 'sending',
  Done: 'done',
  Refused: 'refused',
} as const;
export type AttachPhase = (typeof AttachPhase)[keyof typeof AttachPhase];

/** How one surface takes a file: the checks it makes before sending, and the send itself. */
export interface AttachAdapter<T> {
  /** Why the file can't go, said before anything is sent; null when it can. */
  readonly check?: (file: File) => string | null;
  /** Sends the file, reporting how much has gone (0 to 1); rejects with the reason it was refused. */
  readonly send: (
    file: File,
    report: (fraction: number) => void,
    signal: AbortSignal,
  ) => Promise<T>;
}

/** What changed for one file: its phase, and with it how far it is, why it was refused or what came back. */
export type AttachStep<T> =
  | { readonly phase: typeof AttachPhase.Sending; readonly progress: number }
  | { readonly phase: typeof AttachPhase.Done; readonly result: T }
  | { readonly phase: typeof AttachPhase.Refused; readonly reason: string };

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Sends each file in turn, telling `onStep` as it goes. A refused file is named with its reason and the rest
 * carry on. `skip` is asked before each file starts, so one removed while it waited is never sent.
 */
export async function runAttach<T>(
  files: readonly File[],
  adapter: AttachAdapter<T>,
  onStep: (index: number, step: AttachStep<T>) => void,
  options: { readonly signal?: AbortSignal; readonly skip?: (index: number) => boolean } = {},
): Promise<void> {
  const signal = options.signal ?? new AbortController().signal;
  // Asked again after each wait: the surface may have gone while a file was on its way.
  const stopped = (): boolean => signal.aborted;
  for (const [index, file] of files.entries()) {
    if (stopped()) return;
    if (options.skip?.(index) === true) continue;
    const refusal = adapter.check?.(file) ?? null;
    if (refusal !== null) {
      onStep(index, { phase: AttachPhase.Refused, reason: refusal });
      continue;
    }
    onStep(index, { phase: AttachPhase.Sending, progress: 0 });
    try {
      const result = await adapter.send(
        file,
        (progress) => {
          onStep(index, { phase: AttachPhase.Sending, progress });
        },
        signal,
      );
      onStep(index, { phase: AttachPhase.Done, result });
    } catch (error) {
      if (stopped()) return;
      onStep(index, { phase: AttachPhase.Refused, reason: reasonOf(error) });
    }
  }
}
