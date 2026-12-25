/** The longest a timer can wait: an app 10db runs has no timeout of its own, and runs until stopped. */
export const NO_TIMEOUT_MS = 2 ** 31 - 1;

/** Whether `done`, a stopped command's run, settles within `ms`. */
export async function exitedWithin(done: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const exited = await Promise.race([
    done.then(() => true),
    new Promise<boolean>((resolve) => {
      // A real timer on purpose: it bounds a real child process.
      timer = setTimeout(() => {
        resolve(false);
      }, ms);
    }),
  ]);
  clearTimeout(timer);
  return exited;
}
