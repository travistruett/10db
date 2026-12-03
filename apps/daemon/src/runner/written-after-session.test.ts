import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { splitWrittenAfter } from './written-after-session';

describe('splitWrittenAfter', () => {
  let checkout = '';
  beforeEach(() => {
    checkout = mkdtempSync(join(tmpdir(), 'written-after-'));
  });
  afterEach(() => {
    rmSync(checkout, { recursive: true, force: true });
  });

  const endedAt = Date.parse('2026-12-03T13:47:00.000Z');
  const touch = (path: string, atMs: number): void => {
    writeFileSync(join(checkout, path), 'x');
    utimesSync(join(checkout, path), atMs / 1000, atMs / 1000);
  };

  // Value: protects=a path written after the session ended is never the run's own;
  // fails_when=the split keeps a later write or drops an earlier one;
  // why_new=claims and retry accounting (core);
  // no_claim=does not prove who wrote the file or that writes during the session are caught
  it('calls a path written after the session ended another writer’s, and any other path the run’s', () => {
    touch('before.txt', endedAt - 1_000);
    touch('equal.txt', endedAt);
    touch('after.txt', endedAt + 12_000);

    expect(
      splitWrittenAfter(checkout, ['before.txt', 'equal.txt', 'after.txt', 'gone.txt'], endedAt),
    ).toEqual({
      own: ['before.txt', 'equal.txt', 'gone.txt'],
      after: [{ path: 'after.txt', writtenMs: endedAt + 12_000 }],
    });
  });
});
