import { PictureVerdict } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { noteLines, picturesSection } from './pr-pictures';

const route = '/a`**bold**` [link](https://example.com)`';

describe('picture text', () => {
  it('keeps a route with a backtick inside one code span', () => {
    const lines = noteLines({ same: [{ title: 'Page', route }], afterOnly: [], loading: [] });
    const section = picturesSection('o/r', 'sha', [
      {
        title: 'Page',
        route,
        before: null,
        after: null,
        verdict: PictureVerdict.AfterOnly,
        why: 'no before was taken',
        composite: null,
      },
    ]);
    for (const text of [...lines, section]) {
      expect(text).toContain('`/a**bold** [link](https://example.com)`');
      expect(text.match(/`/g)).toHaveLength(2);
    }
  });
});
