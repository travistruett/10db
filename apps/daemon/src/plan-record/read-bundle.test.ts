import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readBundleFile, type BundleReadRules } from './read-bundle';

let base: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'read-bundle-')));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

const rules = (): BundleReadRules => ({
  dataDir: join(base, 'data'),
  worktreeRoot: join(base, 'worktrees'),
  sandboxRoots: [join(base, 'lanes')],
});

/** A file that is not JSON, so a read that gets past its guards is refused for another reason. */
function fileIn(folder: string): string {
  mkdirSync(join(base, folder));
  const path = join(base, folder, 'bundle.json');
  writeFileSync(path, 'x');
  return path;
}

/** The refusal of a bundle file; `message` is its text or a matcher for it. */
const refused = (message: unknown) => ({
  ok: false,
  errors: [{ path: 'bundlePath', message }],
});

describe('readBundleFile', () => {
  it('names the folder a bundle is refused for and says to move it', async () => {
    const path = fileIn('lanes');
    expect(await readBundleFile(path, rules())).toEqual(
      refused(
        `${path} lies at or under a sandbox root (${join(base, 'lanes')}); move the bundle elsewhere`,
      ),
    );
  });

  it('refuses a file whose folder is swapped for a link while it is opened', async () => {
    const path = fileIn('effort');
    fileIn('other');
    symlinkSync(join(base, 'other'), join(base, 'link'));
    const read = readBundleFile(path, rules());
    // The open is not yet answered: every check of what was opened runs after the swap.
    renameSync(join(base, 'effort'), join(base, 'effort-was'));
    renameSync(join(base, 'link'), join(base, 'effort'));
    // An open that lands between the two renames finds nothing, which is a refusal too.
    const why: unknown = expect.stringMatching(
      /was moved or linked elsewhere while it was opened$|does not exist$/,
    );
    expect(await read).toEqual(refused(why));
  });

  it('refuses a file that grows while it is read', async () => {
    const path = fileIn('effort');
    const read = readBundleFile(path, rules());
    // One byte per turn of the event loop, so some land between the size read and the bytes read.
    let growing = true;
    const grow = (): void => {
      if (!growing) return;
      appendFileSync(path, 'x');
      setImmediate(grow);
    };
    setImmediate(grow);
    const result = await read;
    growing = false;
    expect(result).toEqual(refused(`${path} changed while it was read; import it again`));
  });
});
