import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConflictError, InvalidError } from '@10db/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { fileInCopy, pathInFolder } from './open-in-editor';

// Value: protects=Open in Editor on a turn's file opens only a file inside the pass's copy;
// fails_when=a path that is absolute, climbs out with `..` or links out is opened, or a deleted file is sent on;
// why_new=core: the sandbox's edge, a builder-facing route that names a path;
// no_claim=the editor opens or honours the line.
describe('fileInCopy', () => {
  const root = mkdtempSync(join(tmpdir(), 'file-in-copy-'));
  const copy = join(root, 'copy');
  mkdirSync(join(copy, 'src'), { recursive: true });
  writeFileSync(join(copy, 'src', 'card.tsx'), 'x');
  writeFileSync(join(root, 'secret.env'), 'x');
  symlinkSync(join(root, 'secret.env'), join(copy, 'src', 'link.env'));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('resolves a relative path to a file inside the copy', () => {
    expect(fileInCopy(copy, 'src/card.tsx')).toBe(join(copy, 'src', 'card.tsx'));
  });

  it('refuses a path outside the copy, or a link that leads out', () => {
    for (const path of ['../secret.env', 'src/../../x', '/etc/passwd', '', '.', 'src/link.env'])
      expect(() => fileInCopy(copy, path)).toThrow(InvalidError);
  });

  it('says a file that is gone is gone', () => {
    expect(() => fileInCopy(copy, 'src/deleted.tsx')).toThrow(ConflictError);
  });

  it('accepts by its words a path that is not on disk, for a diff read from git objects', () => {
    expect(pathInFolder(copy, 'src/created-in-turn.tsx')).toBe(
      join(copy, 'src', 'created-in-turn.tsx'),
    );
    expect(pathInFolder(copy, 'src/link.env')).toBe(join(copy, 'src', 'link.env'));
    expect(() => pathInFolder(copy, '../x')).toThrow(InvalidError);
  });
});
