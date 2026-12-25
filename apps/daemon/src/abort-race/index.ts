/** The promise's value, or a rejection as soon as `signal` aborts, whichever comes first. */
export function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(new Error('aborted'));
    };
    if (signal.aborted) {
      onAbort();
      // Nobody waits for the promise now, and a rejection left unhandled ends the daemon.
      promise.catch(() => undefined);
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

/** The work's value, or `whenAborted` as soon as `signal` aborts first; the work itself is left running. */
export function valueOrWhenAborted<T, A>(
  work: Promise<T>,
  signal: AbortSignal,
  whenAborted: A,
): Promise<T | A> {
  return new Promise<T | A>((resolve, reject) => {
    const onAbort = (): void => {
      resolve(whenAborted);
    };
    if (signal.aborted) {
      onAbort();
      // Nobody waits for the work now, and a rejection left unhandled ends the daemon.
      work.catch(() => undefined);
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}
