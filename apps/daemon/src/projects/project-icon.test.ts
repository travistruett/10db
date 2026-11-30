import { PROJECT_ICON_MAX_BYTES, PROJECT_ICON_REFUSAL } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { checkProjectIcon } from './project-icon';

const base64 = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'base64'));
const ascii = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'latin1'));

/** One pixel each, as an image editor writes them. */
const PNG = base64(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
);
const WEBP = base64('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==');
/** A start of image, one frame header and an end of image: the least a whole JPEG is. */
const JPEG = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff,
  0xd9,
]);

const tooBig = new Uint8Array(PROJECT_ICON_MAX_BYTES + 1);
tooBig.set(PNG.subarray(0, PNG.length - 12));
tooBig.set(PNG.subarray(PNG.length - 12), tooBig.length - 12);

describe('checkProjectIcon', () => {
  it.each([
    ['a PNG', PNG, 'image/png'],
    ['a JPEG', JPEG, 'image/jpeg'],
    ['a WebP', WEBP, 'image/webp'],
  ])('takes %s by its bytes', (_name, bytes, mediaType) => {
    expect(checkProjectIcon(bytes)).toEqual({ mediaType, bytes });
  });

  it.each([
    ['an SVG', ascii('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    [
      'a PNG signature over garbage',
      Uint8Array.from([...PNG.subarray(0, 8), ...ascii('x'.repeat(64))]),
    ],
    ['no bytes', new Uint8Array(0)],
    ['a whole PNG over the cap', tooBig],
  ])('refuses %s, saying what is allowed', (_name, bytes) => {
    expect(() => checkProjectIcon(bytes)).toThrow(PROJECT_ICON_REFUSAL);
  });
});
