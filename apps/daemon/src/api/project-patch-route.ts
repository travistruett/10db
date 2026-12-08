import { ProjectPatch } from '@10db/contracts';

/** The refusal a body gets when it moves a project's account or harness without the pair its draft showed. */
export const PAIR_PATCH_NEEDS_EXPECTED =
  'Send expectedAccountId and expectedFallbackAccountId with a change of account, backup or harness';

function touchesPair(patch: ProjectPatch): boolean {
  return (
    patch.accountId !== undefined ||
    patch.fallbackAccountId !== undefined ||
    patch.harness !== undefined ||
    patch.fallbackHarness !== undefined
  );
}

/**
 * `PATCH /projects/:projectId`'s body. A caller that changes the account, backup or harness says which pair it
 * saw, so the store can refuse a save that would undo a move it didn't see. The daemon's own writers (moves,
 * limit cards, move-back) act on the row they read and call the store without it.
 */
export const ProjectPatchRequest = ProjectPatch.refine(
  (p) =>
    !touchesPair(p) ||
    (p.expectedAccountId !== undefined && p.expectedFallbackAccountId !== undefined),
  { message: PAIR_PATCH_NEEDS_EXPECTED, path: ['expectedAccountId'] },
);
