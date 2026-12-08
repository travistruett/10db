import { getBatch, getPass } from '@10db/db';
import {
  createPassCopyRuns,
  openPass,
  type DeliveryContext,
  type PassCopyDeps,
  type PassCopyRuns,
  type PassOpened,
  type PassOpenDeps,
  type PassOpenInput,
} from '../src/delivery';
import { waitFor } from './fixtures';

// A pass opened as production opens one: `openPass` writes it and a run of `createPassCopyRuns` cuts its
// copy of the repository, which these tests wait for. The copy's app and setup are fakes that answer at once.

/** A copy whose app is up at no address and whose setup, if a stack project asks for one, can't run. */
export const QUIET_COPY_DEPS: PassCopyDeps = {
  apps: {
    ensure: () => Promise.resolve({ up: true, appUrl: null }),
    restart: () => Promise.resolve(),
    stop: () => Promise.resolve(),
    address: () => null,
    verify: () => Promise.resolve(null),
    verifying: () => false,
    copyLog: () => Promise.resolve(''),
  },
  setup: {
    run: () => Promise.resolve({ kind: 'cannot', problem: 'no setup here', tried: [] }),
  },
};

/** The folder of the pass's copy, once it is cut. */
export function copyFolderOf(ctx: Pick<DeliveryContext, 'state'>, opened: PassOpened): string {
  const folder = getBatch(ctx.state.db, opened.batch.id).worktreePath;
  if (folder === null) throw new Error(`pass ${opened.pass.name} has no copy folder`);
  return folder;
}

/**
 * Opens a pass through `openPass` and resolves once its copy is `ready`. The copy is cut from origin's
 * base, so a test pushes the commits it wants in the copy first. `copies` runs the cut; pass the same
 * runs a test later restarts or retires the copy with.
 */
export async function openPassInCopy(
  ctx: DeliveryContext,
  input: PassOpenInput,
  deps: PassOpenDeps,
  copies: PassCopyRuns = createPassCopyRuns(ctx, QUIET_COPY_DEPS),
): Promise<PassOpened> {
  const opened = await openPass(ctx, input, { ...deps, copies });
  await waitFor(() => getPass(ctx.state.db, opened.pass.id).copy.state === 'ready');
  return opened;
}
