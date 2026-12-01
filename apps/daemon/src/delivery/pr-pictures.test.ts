import { PictureVerdict } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { markdownText, noteLines, picturesSection } from './pr-pictures';

const route = '/a`**bold**` [link](https://example.com)`';

describe('picture text', () => {
  it('keeps a route with a backtick inside one code span', () => {
    const lines = noteLines({
      same: [{ title: 'Page', route }],
      afterOnly: [],
      loading: [],
      stepsFailed: [],
    });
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

  it('writes a page’s words as plain text: no link, image, heading or mention', () => {
    const text = markdownText('Button [x](https://evil.example) ![i](u)\n# Head @bob <b>');
    expect(text).not.toMatch(/\n/);
    expect(text).not.toMatch(/(?<!\\)[[\]()!#<>]/);
    expect(text).not.toContain('@bob');
  });
});
