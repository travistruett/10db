import { InvalidError } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { fileInCopy } from './open-in-editor';

// Value: protects=Open in Editor on a turn's file opens only a file inside the pass's copy;
// fails_when=a path that is absolute or climbs out with `..` is opened; why_new=core: the sandbox's
// edge, a builder-facing route that names a path; no_claim=the editor opens or honours the line.
describe('fileInCopy', () => {
  const copy = '/Users/b/.10db/copies/amber-fox';

  it('resolves a relative path inside the copy', () => {
    expect(fileInCopy(copy, 'src/views/settings/card.tsx')).toBe(
      '/Users/b/.10db/copies/amber-fox/src/views/settings/card.tsx',
    );
  });

  it('refuses a path outside the copy', () => {
    for (const path of ['../other/secret.env', 'src/../../x', '/etc/passwd', '', '.'])
      expect(() => fileInCopy(copy, path)).toThrow(InvalidError);
  });
});
