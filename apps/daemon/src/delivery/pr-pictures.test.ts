import { PictureVerdict } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { markdownText, noteLines, picturesSection, postedImages } from './pr-pictures';

const route = '/a`**bold**` [link](relative)`';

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
      expect(text).toContain('`/a**bold** [link](relative)`');
      expect(text.match(/`/g)).toHaveLength(2);
    }
  });

  it('writes a page’s words as plain text: no link, image, heading or mention', () => {
    const text = markdownText('Button [x](https://evil.example) ![i](u)\n# Head @bob <b>');
    expect(text).not.toMatch(/\n/);
    expect(text).not.toMatch(/(?<!\\)[[\]()!#<>]/);
    expect(text).not.toContain('@bob');
  });

  it('withholds a sensitive route from filenames, image text, headings, and notes', () => {
    const held = ['gh', 'p_', 'a'.repeat(36)].join('');
    const sensitive = `/people/${held}`;
    const pair = {
      title: 'People',
      route: sensitive,
      before: null,
      after: null,
      verdict: PictureVerdict.AfterOnly,
      why: 'no before was taken',
      composite: {
        name: `1-people-${held}-steps.gif`,
        storedPath: '/safe/picture.gif',
        format: 'gif' as const,
        caption: null,
        alsoIn: null,
      },
    };
    const output = JSON.stringify([
      postedImages([pair]),
      picturesSection('o/r', 'sha', [pair]),
      noteLines({
        same: [{ title: 'People', route: sensitive }],
        afterOnly: [{ title: 'People', route: sensitive, why: 'no before was taken' }],
        loading: [{ title: 'People', route: sensitive, reason: 'still changing' }],
        stepsFailed: [{ title: 'People', route: sensitive, failedStep: 1, why: 'stopped' }],
      }),
    ]);

    expect(output).not.toContain(held);
  });

  it('keeps an ordinary product route even though the outbound scanner recognizes a path', () => {
    const ordinary = '/people/42';
    const lines = noteLines({
      same: [{ title: 'People', route: ordinary }],
      afterOnly: [],
      loading: [],
      stepsFailed: [],
    });

    expect(lines).toEqual(['Looked the same: `/people/42`']);
  });
});
