import { describe, expect, it } from 'vitest';
import { splitDiffByFile } from './test-cases';

describe('splitting a diff by file', () => {
  it('keys a file whose path holds " b/" by the whole path', () => {
    const diff = 'diff --git a/a b/one.test.ts b/a b/one.test.ts\n+it();';

    expect([...splitDiffByFile(diff).keys()]).toEqual(['a b/one.test.ts']);
  });
});
