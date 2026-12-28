import { mintId } from '@10db/contracts';
import { createTestStore, setAppSetting } from '@10db/db';
import { describe, expect, it, vi } from 'vitest';
import { projectLiveSystems } from './live-systems';

describe('a project’s live systems', () => {
  it('a stored value that is not the shape reads as empty, and says so', () => {
    const test = createTestStore();
    const project = mintId('Project');
    test.store.write((ctx) => {
      setAppSetting(ctx, `trust-live.${project}`, ['ok', 'bad\nline']);
    });
    const warn = vi.fn();
    expect(projectLiveSystems(test.store.db, project, warn)).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    test.close();
  });
});
