import { AreaRole, type AreaDef } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { taskDto } from '../../test/fixtures';
import { cardSummary } from './task-card';

const AREAS: AreaDef[] = [
  { name: 'shape', globs: ['src/shape/**'], role: AreaRole.Page, label: 'Plan' },
  { name: 'greeting', globs: ['src/greeting/**'] },
];

describe('cardSummary', () => {
  it('says a page by its label and any other area by its name', () => {
    const task = taskDto({ areas: ['shape', 'greeting'] });
    expect(cardSummary(task, AREAS, undefined, new Map())).toContain('Areas: Plan, greeting.');
  });
});
