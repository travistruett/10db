import { describe, expect, it } from 'vitest';
import { FRESH_TABS_KEY, readFreshTabs } from './fresh-tabs';

const project = 'prj_01a18498-f2a8-701a-b165-3c75ccb83cc7';

describe('readFreshTabs', () => {
  it('reads one fresh tab per project from a window that kept two', () => {
    localStorage.setItem(
      FRESH_TABS_KEY,
      JSON.stringify([
        {
          id: 'ea6412029c5e',
          projectId: project,
          model: null,
          effort: null,
          position: 0,
          plan: true,
        },
        {
          id: 'ac47df42d3f6',
          projectId: project,
          model: null,
          effort: null,
          position: 4,
          plan: false,
        },
      ]),
    );
    expect(readFreshTabs().map((tab) => tab.id)).toEqual(['ea6412029c5e']);
  });
});
