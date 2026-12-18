import { firstExecutable, installCandidates } from '../git';

/**
 * The gh every `gh` call runs: the one `TENDB_GH_PATH` names while it is an executable file, else the first
 * in the fixed install prefixes, by the path it was found at, which survives an upgrade; never one on the
 * login PATH, where a lane could put one. The override comes from the daemon's own environment, read at
 * start, and never from a lane's or a session's. Null when none is installed there.
 */
export function resolveGh(
  override?: string,
  candidates: readonly string[] = installCandidates('gh'),
): string | null {
  return firstExecutable(override === undefined ? candidates : [override, ...candidates]);
}
