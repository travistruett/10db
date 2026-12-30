import { isAbsolute, resolve } from 'node:path';
import { isEqualOrUnder } from './protected-reads';
import { realOrSelf } from './real-or-self';

/** What kind of ground a lane-writable root is, as a refusal names it. */
export const LaneWritableKind = {
  Project: "a project's folder",
  Worktrees: 'the worktree folder',
  Temp: 'a temp folder',
  Notes: "a project's notes folder",
} as const;
export type LaneWritableKind = (typeof LaneWritableKind)[keyof typeof LaneWritableKind];

/** One root a lane can write, as written or as its real path. */
export interface LaneWritableRoot {
  readonly path: string;
  readonly kind: LaneWritableKind;
}

/** The system temp dirs as programs name them, beside their real paths. */
const TEMP_ALIASES = ['/tmp', '/var/tmp'] as const;

/**
 * Every root a lane can write, each beside its real path: every checkout, the whole worktree base (so a
 * worktree made after a session starts is under it), every lane temp root, the system temp dirs, and the
 * folders projects name for their notes, which a chat's session writes. The one list for what must never run
 * outside the sandbox.
 */
export function laneWritableRoots(roots: {
  readonly checkouts: readonly string[];
  readonly worktreeBase: string;
  readonly notesFolders: readonly string[];
  readonly sandboxTempRoots: readonly string[];
  readonly systemTempRoots: readonly string[];
}): LaneWritableRoot[] {
  const listed: LaneWritableRoot[] = [
    ...roots.checkouts.map((path) => ({ path, kind: LaneWritableKind.Project })),
    { path: roots.worktreeBase, kind: LaneWritableKind.Worktrees },
    ...[...roots.sandboxTempRoots, ...roots.systemTempRoots, ...TEMP_ALIASES].map((path) => ({
      path,
      kind: LaneWritableKind.Temp,
    })),
    ...roots.notesFolders.map((path) => ({ path, kind: LaneWritableKind.Notes })),
  ];
  const seen = new Set<string>();
  const all: LaneWritableRoot[] = [];
  for (const root of listed) {
    for (const path of [root.path, realOrSelf(root.path)]) {
      if (seen.has(path)) continue;
      seen.add(path);
      all.push({ path, kind: root.kind });
    }
  }
  return all;
}

/**
 * The kind of lane-writable root `path` lies in, or null. It is judged as written (relative to `base`)
 * and as its real path, the nearest existing ancestor resolved, so a path that doesn't exist yet is
 * judged by where it would be.
 */
export function underLaneWritable(
  path: string,
  roots: readonly LaneWritableRoot[],
  base: string,
): LaneWritableKind | null {
  // The raw spelling keeps its `..`: the kernel resolves a link before the `..` after it, so the real path
  // is taken from the unnormalized text, and the raw text is checked as written too.
  const raw = isAbsolute(path) ? path : `${base}/${path}`;
  const written = resolve(raw);
  const real = realOrSelf(raw);
  const root = roots.find(
    (r) =>
      isEqualOrUnder(raw, r.path) ||
      isEqualOrUnder(written, r.path) ||
      isEqualOrUnder(real, r.path),
  );
  return root?.kind ?? null;
}
