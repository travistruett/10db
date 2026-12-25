import { describe, expect, it } from 'vitest';
import {
  checkGeneratedSizes,
  GeneratedFileTooLargeError,
  MAX_COMMIT_FILE_BYTES,
  MAX_FIXTURE_BYTES,
} from './codex-fixture-limits';

// A schema that grew at a pin bump once wrote a fixture no one could commit.
describe('checkGeneratedSizes', () => {
  it('names each file over its limit and accepts the rest', () => {
    const fits = new Map([
      ['fixtures/A.json.gz', Buffer.alloc(MAX_FIXTURE_BYTES)],
      ['schema/B.json', Buffer.alloc(MAX_FIXTURE_BYTES + 1)],
    ]);
    expect(() => {
      checkGeneratedSizes(fits);
    }).not.toThrow();

    const tooLarge = new Map([
      ...fits,
      ['fixtures/C.json.gz', Buffer.alloc(MAX_FIXTURE_BYTES + 1)],
      ['schema/D.json', Buffer.alloc(MAX_COMMIT_FILE_BYTES + 1)],
    ]);
    expect(() => {
      checkGeneratedSizes(tooLarge);
    }).toThrow(GeneratedFileTooLargeError);
    expect(() => {
      checkGeneratedSizes(tooLarge);
    }).toThrow(/fixtures\/C\.json\.gz.*schema\/D\.json/s);
  });
});
