import { describe, expect, it } from 'vitest';
import { pickerNonce, pickerTagStream } from './picker-tag';

/** What the stream makes of a page sent in `chunks`. */
async function tagged(chunks: (string | Buffer)[], nonce = ''): Promise<Buffer> {
  const stream = pickerTagStream(nonce);
  const out: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => out.push(chunk));
  const done = new Promise<void>((resolve) => stream.once('end', resolve));
  for (const chunk of chunks) stream.write(chunk);
  stream.end();
  await done;
  return Buffer.concat(out);
}

const APP = 'https://app.example.com';
const TAG = '<script src="/__10db/picker.js"></script>';

describe('the picker tag stream', () => {
  it('writes the tag once, right after <head>, even when the tag is split between chunks', async () => {
    const out = await tagged(['<html><he', 'ad><title>x</title></head><head>']);
    expect(out.toString()).toBe(`<html><head>${TAG}<title>x</title></head><head>`);
  });

  it('matches <HEAD lang> in any case, not <header>, and carries the nonce', async () => {
    expect((await tagged(['<header></header><HEAD lang="en"><b>'], 'abc')).toString()).toBe(
      `<header></header><HEAD lang="en"><script src="/__10db/picker.js" nonce="abc"></script><b>`,
    );
  });

  it('lets a body with no head in 32 KB through byte for byte', async () => {
    const body = Buffer.alloc(40 * 1024, 'x');
    body.write('<head>', 33_000);
    const chunks = [body.subarray(0, 20_000), body.subarray(20_000)];
    expect((await tagged(chunks)).equals(body)).toBe(true);
    expect(
      (await tagged([Buffer.from([0xff, 0x00, 0x3c])])).equals(Buffer.from([0xff, 0x00, 0x3c])),
    ).toBe(true);
  });
});

describe('the nonce the picker needs', () => {
  it("is '' for no policy and for a same-origin script source", () => {
    expect(pickerNonce([], APP)).toBe('');
    expect(pickerNonce(["script-src 'self'"], APP)).toBe('');
    expect(pickerNonce(["img-src 'none'"], APP)).toBe('');
  });

  it("is the nonce under 'strict-dynamic' and null when the policy forbids the script", () => {
    expect(pickerNonce(["script-src 'nonce-abc' 'strict-dynamic'"], APP)).toBe('abc');
    expect(pickerNonce(["script-src 'self' 'nonce-abc' 'strict-dynamic'"], APP)).toBe('abc');
    expect(pickerNonce(["script-src 'self'; script-src-elem 'none'"], APP)).toBeNull();
    expect(pickerNonce(["script-src 'nonce-'"], APP)).toBeNull();
    expect(pickerNonce(["script-src 'none'"], APP)).toBeNull();
    expect(pickerNonce(["default-src 'none'"], APP)).toBeNull();
  });

  it("is '' for a source that names the app by scheme, wildcard or host, and null for another's", () => {
    for (const source of ['*', 'https:', 'app.example.com', 'https://*.example.com'])
      expect.soft(pickerNonce([`script-src ${source} 'unsafe-inline'`], APP), source).toBe('');
    for (const source of [
      'http:',
      'cdn.example.org',
      'app.example.com:8443',
      'app.example.com/js/',
    ])
      expect.soft(pickerNonce([`script-src ${source}`], APP), source).toBeNull();
  });

  it('needs every policy of every header to allow it', () => {
    expect(pickerNonce(["script-src 'self', script-src 'none'"], APP)).toBeNull();
    expect(pickerNonce(["script-src 'self'", "script-src 'none'"], APP)).toBeNull();
    expect(pickerNonce(["script-src 'self', script-src 'nonce-q'"], APP)).toBe('q');
    expect(pickerNonce(["script-src 'nonce-a\"b'"], APP)).toBeNull();
  });
});
