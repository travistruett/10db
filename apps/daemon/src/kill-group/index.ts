/** Kills the process group `pid` leads, if there is still one; a child that never started has no pid. */
export function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // The group already exited. Throwing here would be an uncaught exception in a timer.
  }
}
