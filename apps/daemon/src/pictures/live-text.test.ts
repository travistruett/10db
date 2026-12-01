import type { LiveBox } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { ariaWords } from './aria-caption';
import { declaredTexts, liveLinePair, liveMasks } from './live-text';
import { comparePictures, type DecodedPicture } from './picture-diff';

// The verdict's live-text rule: counts, dates, greetings and declared live regions are data, not a change.

describe('which lines are live', () => {
  it.each<[string, string, boolean]>([
    ['751 tasks', '753 tasks', true],
    ['Friday, November 27', 'Saturday, November 28', true],
    ['Good evening', 'Good morning', true],
    ['3 minutes ago', '5 minutes ago', true],
    ['1 minute ago', '5 minutes ago', true],
    ['10:42 AM', '10:45 AM', true],
    ['step 4 of 5', 'step 3 of 5', true],
    ['2 tasks', '1 task', true],
    ['1 entry', '3 entries', true],
    ['1 match', '2 matches', true],
    ['New', 'Create Invoice', false],
    ['Draft', 'Sent', false],
    ['Save', 'Save 2', false],
    ['2 items', '2 tasks', false],
    ['Market', 'Marked', false],
    ['New', 'NEW', false],
    ['1 tasks', '1 task', false],
    ['Limit 5 files', 'Limit 5 file', false],
    ['3 news', '3 new', false],
    ['Good Morning', 'Good morning', false],
  ])('%s / %s -> %s', (removed, added, live) => {
    expect(liveLinePair(removed, added)).toBe(live);
  });
});

const PAGE = { width: 1000, height: 1000 };

const box = (text: string, declared: boolean, x = 0, y = 0): LiveBox => ({
  x,
  y,
  width: 40,
  height: 10,
  text,
  declared,
});

describe('a snapshot diff with live text', () => {
  it('words nothing for the link whose live child changed, and still words a real change', () => {
    const live = {
      before: declaredTexts(
        [box('Your Mac is very busy', true)],
        [box('New work is waiting', true)],
      ),
      after: declaredTexts(
        [box('New work is waiting', true)],
        [box('Your Mac is very busy', true)],
      ),
    };
    const before =
      '- link "Factory Your Mac is very busy"\n- paragraph: Due Nov 27\n- button "New"';
    const after = '- link "Factory New work is waiting"\n- paragraph: Due Nov 27\n- button "New"';
    expect(ariaWords(before, after, live)).toEqual([]);
    expect(ariaWords(before, after)).not.toEqual([]);
    expect(
      ariaWords(`${before}\n- time: Nov 27`, `${after}\n- time: Nov 28`, {
        before: [...live.before, 'Nov 27'],
        after: [...live.after, 'Nov 28'],
      }),
    ).toEqual([]);
    expect(ariaWords(before, after.replace('"New"', '"Create Invoice"'), live)).toEqual([
      'Button New is now Create Invoice',
    ]);
  });

  it.each([
    ['- button "Save 5"', '- button "Save"', '5'],
    ['- button "Buy now"', '- button "Buy"', 'now'],
  ])('a short declared text does not cut a word out of %s', (before, after, text) => {
    const live = { before: [text], after: [text] };
    expect(ariaWords(before, after, live)).not.toEqual([]);
  });

  it('drops the lines under a timer and the pair of a count changing', () => {
    const before = '- timer "Clock":\n  - text: 10:42\n- heading "751 tasks"';
    const after = '- timer "Clock":\n  - text: 10:45\n- heading "753 tasks"';
    expect(ariaWords(before, after, { before: [], after: [] })).toEqual([]);
  });
});

describe('the masks and the pixels', () => {
  const picture = (paint: [number, number][]): DecodedPicture => {
    const data = new Uint8Array(64 * 64 * 4).fill(255);
    for (const [x, y] of paint)
      for (let j = 0; j < 8; j += 1)
        for (let i = 0; i < 8; i += 1)
          data.fill(0, ((y + j) * 64 + x + i) * 4, ((y + j) * 64 + x + i) * 4 + 3);
    return { width: 64, height: 64, data };
  };

  it('counts a changed pixel outside a paired mask and not inside one', () => {
    const masks = liveMasks(
      [box('751 tasks', false, 0, 0)],
      [box('753 tasks', false, 10, 0)],
      PAGE,
    );
    expect(masks).toHaveLength(2);
    expect(liveMasks([box('Save', false)], [box('Save 2', false, 5, 0)], PAGE)).toEqual([]);
    expect(liveMasks([box('a', true)], [box('b', true)], PAGE)).toHaveLength(2);
    const blank = picture([]);
    const live = { ...blank, data: picture([[2, 2]]).data };
    const far = { ...blank, data: picture([[48, 48]]).data };
    const masked = [{ x: 0, y: 0, width: 16, height: 16 }];
    expect(comparePictures(blank, live, new Set(), masked).kind).toBe('same');
    expect(comparePictures(blank, far, new Set(), masked).kind).toBe('changed');
  });
});

describe('what a page declares live cannot hide a change', () => {
  const sized = (width: number, height: number, text: string, x = 0, y = 0): LiveBox => ({
    x,
    y,
    width,
    height,
    text,
    declared: true,
  });

  it.each<[string, LiveBox[], LiveBox[], number]>([
    ['declared in both shots', [box('a', true)], [box('b', true, 5, 0)], 2],
    ['declared only in the after', [], [box('a', true)], 0],
    ['declared only in the before', [box('a', true)], [], 0],
    ['declared over another place', [box('a', true)], [box('a', true, 500, 500)], 0],
    ['past the edge, clamped', [sized(100, 10, 'a', 950)], [sized(100, 10, 'a', 950)], 2],
    ['one over a quarter of the page', [sized(520, 500, 'a')], [sized(520, 500, 'a')], 0],
    ['one region of 16% in both shots', [sized(400, 400, 'a')], [sized(400, 400, 'a')], 2],
    [
      'all together over 30% of the page',
      [0, 200, 400, 600].map((x) => sized(160, 500, 'a', x)),
      [0, 200, 400, 600].map((x) => sized(160, 500, 'a', x)),
      0,
    ],
    [
      'a container around a declared time',
      [sized(80, 16, 'Nov 27', 20, 20)],
      [sized(80, 16, 'Nov 27', 20, 20), sized(600, 380, 'box', 0, 0)],
      2,
    ],
    [
      'a declared region blown up to a container in the after',
      [sized(80, 16, 'Nov 27', 20, 20)],
      [sized(600, 380, 'Nov 27', 20, 20)],
      0,
    ],
    [
      'a paired live text blown up to a container',
      [{ ...box('751 tasks', false, 20, 20), width: 80, height: 16 }],
      [{ ...box('752 tasks', false, 20, 20), width: 600, height: 380 }],
      0,
    ],
  ])('%s', (_, before, after, count) => {
    const masks = liveMasks(before, after, PAGE);
    expect(masks).toHaveLength(count);
    for (const m of masks) expect(m.x + m.width).toBeLessThanOrEqual(PAGE.width);
  });

  it('cuts the text of a box declared in both shots only', () => {
    expect(declaredTexts([box('Busy', true)], [])).toEqual([]);
    expect(declaredTexts([box('Busy', true)], [box('Idle', true, 5, 0)])).toEqual(['Busy']);
    const time = sized(80, 16, 'Nov 27', 20, 20);
    expect(declaredTexts([sized(1, 1, 'Delete all projects', 40, 25)], [time])).toEqual([]);
    expect(declaredTexts([time], [sized(1, 1, 'Delete all projects', 40, 25)])).toEqual([]);
  });

  it.each<[string, string, string, string[]]>([
    [
      'a text over 60 characters',
      `- paragraph: ${'y'.repeat(80)} ${'x'.repeat(61)}`,
      `- paragraph: ${'y'.repeat(80)} ${'z'.repeat(61)}`,
      ['x'.repeat(61), 'z'.repeat(61)],
    ],
  ])('never cuts %s', (_, before, after, texts) => {
    expect(ariaWords(before, after, { before: texts, after: texts })).not.toEqual([]);
  });
});
