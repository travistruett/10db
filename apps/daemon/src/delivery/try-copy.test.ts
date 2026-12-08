import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { tempDir } from '../../test/fixtures';
import type { AppRuntime } from '../app-runtime';
import { lastCommandRuns } from '../pictures';
import { createTryCopies, type TryCopies } from './try-copy';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** The try copies of a daemon over the harness's repository, with a browser that signs in as told. */
function tryCopies(signIn: Parameters<typeof copyAppRuntime>[1]): {
  readonly tries: TryCopies;
  readonly runtime: AppRuntime;
} {
  const runtime = copyAppRuntime(h, signIn);
  return {
    tries: createTryCopies({
      ...h.ctx,
      runtime,
      signIn: runtime.signInDeps,
    }),
    runtime,
  };
}

const tryBranches = (): string => h.git$('branch', '--list', '10db/try-*');
const worktreeCount = (): number =>
  h.git$('worktree', 'list', '--porcelain').match(/^worktree /gm)?.length ?? 0;

/** A harness whose teardown writes the copy it was told to a file outside the copy. */
function harness(config: { readonly start: string; readonly login: string | null }): string {
  const torn = join(tempDir('torn').path, 'copy');
  h = createDeliveryHarness({
    appStartCommand: config.start,
    devLoginCommand: config.login,
    copyTeardownCommand: `printf %s "$TENDB_COPY_ID" > '${torn}'`,
  });
  return torn;
}

describe('a test of the commands in a throwaway copy', () => {
  it('tears the copy down and removes it after a start that failed', async () => {
    const torn = harness({ start: 'echo no stack; exit 7', login: null });
    const { tries } = tryCopies(() => Promise.reject(new Error('nothing signs in')));

    const result = await tries.run(h.project.id);

    expect(result).toMatchObject({ ok: false, step: 'start' });
    expect(readFileSync(torn, 'utf8')).toMatch(/^[0-9a-f]{12}$/);
    expect(worktreeCount()).toBe(1);
    expect(tryBranches()).toBe('');
    const runs = lastCommandRuns(h.store.db, getProject(h.store.db, h.project.id));
    expect(runs.start).toMatchObject({ ok: false, where: 'copy' });
    expect(runs.start?.output).toContain('no stack');
    expect(runs.teardown).toMatchObject({ ok: true });
  });

  it('is torn down and removed by the next daemon when this one died in it', async () => {
    const torn = harness({ start: 'echo http://127.0.0.1:9999', login: 'echo /in' });
    const reached = Promise.withResolvers<undefined>();
    // The browser never answers, so the run is left where a daemon that died would leave it.
    const { tries: died } = tryCopies(() => {
      reached.resolve(undefined);
      return new Promise<never>(() => undefined);
    });
    void died.run(h.project.id);
    await reached.promise;
    expect(worktreeCount()).toBe(2);
    expect(existsSync(torn)).toBe(false);

    await tryCopies(() => Promise.reject(new Error('unused'))).runtime.sweep();

    expect(existsSync(torn)).toBe(true);
    expect(worktreeCount()).toBe(1);
    expect(tryBranches()).toBe('');
  });
});
