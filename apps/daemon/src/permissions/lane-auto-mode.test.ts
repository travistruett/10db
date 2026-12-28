import { createTestStore, setAppSetting } from '@10db/db';
import { describe, expect, it, vi } from 'vitest';
import { laneAutoMode } from './lane-auto-mode';

describe('laneAutoMode', () => {
  it('falls back to default mode, with a warning, for a stored value that is not a boolean', () => {
    for (const value of ['"yes"', 1, { on: true }]) {
      const test = createTestStore();
      test.store.write((ctx) => {
        setAppSetting(ctx, 'lane_auto_mode', value);
      });
      const warn = vi.fn();
      expect.soft(laneAutoMode(test.store.db, warn), JSON.stringify(value)).toBe(false);
      expect.soft(warn, JSON.stringify(value)).toHaveBeenCalledOnce();
      test.close();
    }
  });
});
