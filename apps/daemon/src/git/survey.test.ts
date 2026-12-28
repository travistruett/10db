import { describe, expect, it } from 'vitest';
import { parseHistoryLog, parseSurveyLog } from './inspect';

describe('parseSurveyLog', () => {
  it('reads the paths of each commit, newest first, leaving out a commit that changed no file or more than a sweep', () => {
    const many = Array.from({ length: 201 }, (_, n) => `f${String(n)}.ts`).join('\0');
    const ROWS = [
      {
        name: 'two commits, without the newline git prints after the mark',
        out: '\u0001\0\na/one.ts\0b/two.ts\0\u0001\0\nc/three.ts\0',
        paths: [['a/one.ts', 'b/two.ts'], ['c/three.ts']],
      },
      { name: 'a commit that changed no file', out: '\u0001\0\u0001\0\na.ts\0', paths: [['a.ts']] },
      {
        name: 'a commit that changed more files than a sweep',
        out: `\u0001\0\n${many}\0\u0001\0\nkept.ts\0`,
        paths: [['kept.ts']],
      },
      { name: 'an empty log', out: '', paths: [] },
    ];
    for (const { name, out, paths } of ROWS) expect.soft(parseSurveyLog(out), name).toEqual(paths);
  });
});

describe('parseHistoryLog', () => {
  it('reads each commit whole, its message over several lines, and none that changed no file', () => {
    const out =
      '\u0001abc\u0002fix: a reply\u0002Why.\n\nMore.\n\0\nsrc/reply.ts\0src/a b.ts\0' +
      '\u0001def\u0002empty\u0002\0' +
      '\u0001123\u0002fix: b\u0002\0\nb.ts\0';
    expect(parseHistoryLog(out)).toEqual([
      {
        commit: 'abc',
        subject: 'fix: a reply',
        body: 'Why.\n\nMore.\n',
        paths: ['src/reply.ts', 'src/a b.ts'],
      },
      { commit: '123', subject: 'fix: b', body: '', paths: ['b.ts'] },
    ]);
  });
});
