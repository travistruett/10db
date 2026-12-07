import { describe, expect, it } from 'vitest';
import { resolveWindow } from './window';

describe('night report window', () => {
  it('reports the night still running, up to now, when asked before it ends', () => {
    const now = new Date(2026, 11, 7, 3, 0);
    expect(resolveWindow({}, now)).toEqual({ since: new Date(2026, 11, 6, 19, 0), until: now });
  });
});
