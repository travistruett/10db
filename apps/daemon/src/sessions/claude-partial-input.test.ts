import { describe, expect, it } from 'vitest';
import { partialStrings } from './claude-partial-input';

describe('partialStrings', () => {
  const read = (json: string) => Object.fromEntries(partialStrings(json));
  const rows: readonly (readonly [string, string, Record<string, unknown>])[] = [
    [
      'an escaped quote',
      '{"command":"echo \\"hi\\"","x":"y"}',
      {
        command: { value: 'echo "hi"', complete: true },
        x: { value: 'y', complete: true },
      },
    ],
    [
      'a string still open',
      '{"file_path":"src/fo',
      { file_path: { value: 'src/fo', complete: false } },
    ],
    ['an escape cut in two', '{"command":"a\\', { command: { value: 'a', complete: false } }],
    ['a unicode escape cut', '{"command":"a\\u00', { command: { value: 'a', complete: false } }],
    [
      'a nested value before the key',
      '{"edits":[{"file_path":"no"}],"file_path":"yes"}',
      {
        file_path: { value: 'yes', complete: true },
      },
    ],
    [
      'a non-string value before the key',
      '{"limit":20,"ok":true,"file_path":"a.ts"}',
      {
        file_path: { value: 'a.ts', complete: true },
      },
    ],
    ['text cut inside a nested value', '{"edits":[{"a":"b', {}],
    ['no object yet', '', {}],
  ];
  it.each(rows)('reads %s', (_name, json, expected) => {
    expect(read(json)).toEqual(expected);
  });
});
