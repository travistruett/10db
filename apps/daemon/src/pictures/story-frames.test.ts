import { describe, expect, it } from 'vitest';
import type { DecodedPicture } from './picture-diff.js';
import { captionBarHtml, StepGifError, stepGif, zoomWindow } from './story-frames.js';

const VIEW = { width: 1440, height: 900 };

describe('zoomWindow', () => {
  it.each([
    [
      'a small box mid-window',
      { x: 600, y: 400, width: 100, height: 30 },
      VIEW,
      { x: 250, y: 165, width: 800, height: 500 },
    ],
    [
      'a box near the right edge is moved in',
      { x: 1400, y: 400, width: 40, height: 30 },
      VIEW,
      { x: 640, y: 165, width: 800, height: 500 },
    ],
    [
      'a box bigger than the window grows at 16:10',
      { x: 100, y: 100, width: 1000, height: 300 },
      VIEW,
      { x: 76, y: 0, width: 1048, height: 655 },
    ],
    [
      'a box wider than the viewport keeps 16:10 at the largest size that fits',
      { x: 10, y: 400, width: 1900, height: 300 },
      { width: 1920, height: 1080 },
      { x: 96, y: 0, width: 1728, height: 1080 },
    ],
    [
      'a phone viewport is the whole window',
      { x: 10, y: 10, width: 40, height: 40 },
      { width: 375, height: 812 },
      { x: 0, y: 0, width: 375, height: 812 },
    ],
    [
      'no target on 16:10 is the whole window',
      null,
      VIEW,
      { x: 0, y: 0, width: 1440, height: 900 },
    ],
    [
      'no target on 16:9 is the largest 16:10 window, centred',
      null,
      { width: 1920, height: 1080 },
      { x: 96, y: 0, width: 1728, height: 1080 },
    ],
  ])('%s', (_name, target, viewport, expected) => {
    expect(zoomWindow(target, viewport)).toEqual(expected);
  });
});

describe('captionBarHtml', () => {
  it('turns agent text into text, never markup', () => {
    const html = captionBarHtml({
      n: 2,
      of: 3,
      caption: '<img src=x onerror=alert(1)>"',
      window: { x: 0, y: 0, width: 800, height: 500 },
    });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&quot;');
  });

  it('moves above a bottom action instead of covering it', () => {
    const html = captionBarHtml({
      n: 1,
      of: 1,
      caption: 'Save',
      window: { x: 0, y: 400, width: 800, height: 500 },
      target: { x: 24, y: 858, width: 96, height: 32 },
    });

    expect(html).toContain('top:814.00px');
    expect(html).not.toContain('top:856.00px');
  });
});

describe('stepGif', () => {
  const picture = (width: number, height: number): DecodedPicture => ({
    width,
    height,
    data: new Uint8Array(width * height * 4),
  });

  it('encodes adjacent one-pixel aspect rounding at one stable height', () => {
    const gif = stepGif([picture(801, 500), picture(802, 502), picture(800, 500)]);
    expect(Buffer.from(gif).readUInt16LE(8)).toBe(500);

    expect(Buffer.from(gif).subarray(0, 6).toString()).toBe('GIF89a');
  });

  it('still refuses frames whose geometry materially differs', () => {
    expect(() => stepGif([picture(800, 500), picture(800, 503)])).toThrow(StepGifError);
  });
});
