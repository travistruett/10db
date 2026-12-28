import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fitPictures, type ResizePicture } from './fit-picture';
import { readImageSize } from './image-check';

/** A whole PNG of this size by its header, padded to at least `bytes`. */
function png(width: number, height: number, bytes = 45): Uint8Array {
  const out = new Uint8Array(bytes);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(out.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  out.set([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], bytes - 12);
  return out;
}

const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 90, 0, 160, 1, 1, 0, 0, 0xff, 0xd9,
]);

describe('fitPictures', () => {
  it('shrinks a picture too big to go as an image, and leaves one that fits', async () => {
    const heavy = 4 * 1024 * 1024;
    // As PNG the heavy picture stays heavy, so only a JPEG brings it under.
    const resize: ResizePicture = (_from, to, as) => {
      writeFileSync(to, as.format === 'jpeg' ? JPEG : png(3000, 1939));
      return Promise.resolve();
    };
    const small = { name: 'small.png', bytes: png(800, 600) };
    const [retina, left] = await fitPictures(
      [{ name: 'retina.png', bytes: png(3456, 2234) }, small],
      resize,
    );
    expect(retina?.name).toBe('retina.png');
    expect(readImageSize(retina?.bytes ?? new Uint8Array())).toEqual({ width: 3000, height: 1939 });
    expect(left).toBe(small);

    const stillHeavy: ResizePicture = (_from, to, as) => {
      writeFileSync(to, as.format === 'jpeg' ? JPEG : png(2000, 1000, heavy));
      return Promise.resolve();
    };
    const [converted] = await fitPictures(
      [{ name: 'noise.png', bytes: png(2000, 1000, heavy) }],
      stillHeavy,
    );
    expect(converted).toEqual({ name: 'noise.jpg', bytes: JPEG });
  });
});
